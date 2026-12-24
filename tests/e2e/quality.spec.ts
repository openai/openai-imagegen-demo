import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { formatSseChunk } from "../../lib/sse";
import type { PhotoboothRequestPayload } from "../../types/photobooth";

async function stubEdits(page: Page, resultImage?: string) {
  const requests: PhotoboothRequestPayload[] = [];
  await page.route("**/api/photobooth", async (route) => {
    const request: PhotoboothRequestPayload = route.request().postDataJSON();
    requests.push(request);
    await route.fulfill({
      contentType: "text/event-stream",
      body: [
        ...request.styleIds.map((styleId) =>
          formatSseChunk("style-final", {
            styleId,
            imageDataUrl: resultImage ?? request.imageDataUrl,
          }),
        ),
        formatSseChunk("session-complete", {}),
      ].join(""),
    });
  });
  return requests;
}

async function uploadAndGenerate(page: Page) {
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles("public/icon.png");
  await page.getByRole("button", { name: "Generate Styles" }).click();
  await expect(page.getByAltText("Knitted result")).toBeVisible();
}

test("new portraits use the recommended detail model and high complexity", async ({
  page,
}) => {
  const requests = await stubEdits(page);
  await uploadAndGenerate(page);
  expect(requests).toMatchObject([
    { model: "gpt-image-2.6-sunburst", complexity: "high" },
  ]);
});

test("refreshing results does not submit the photo for generation again", async ({
  page,
}) => {
  const requests = await stubEdits(page);
  await uploadAndGenerate(page);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Create another set" }),
  ).toBeVisible();
  await expect(page.getByText(/start from the home page/i)).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(
    await page.evaluate(() => sessionStorage.getItem("photobooth.request")),
  ).toBeNull();
});

test("generation still works when the browser blocks storage", async ({
  page,
}) => {
  await page.addInitScript(() => {
    for (const name of ["sessionStorage", "localStorage"]) {
      Object.defineProperty(window, name, {
        get() {
          throw new DOMException("Storage blocked", "SecurityError");
        },
      });
    }
  });
  const requests = await stubEdits(page);
  await uploadAndGenerate(page);
  expect(requests).toHaveLength(1);
});

test("a delayed file read cannot overwrite a newer portrait", async ({
  page,
}) => {
  await page.goto("/");
  const reader = await page.evaluateHandle(() => {
    const read = FileReader.prototype.readAsDataURL;
    const delayed = Promise.withResolvers<() => Promise<void>>();
    FileReader.prototype.readAsDataURL = function (file) {
      FileReader.prototype.readAsDataURL = read;
      delayed.resolve(
        () =>
          new Promise((resolve) => {
            this.addEventListener("loadend", () => resolve(), { once: true });
            read.call(this, file);
          }),
      );
    };
    return delayed;
  });
  const input = page.locator('input[type="file"]');
  await input.setInputFiles("public/screenshot.png");
  await input.setInputFiles("public/icon.png");
  const selected = page.getByAltText("Selected portrait");
  await expect(selected).toBeVisible();
  const latest = await selected.getAttribute("src");
  await reader.evaluate(async (delayed) => (await delayed.promise)());
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  expect((await selected.getAttribute("src")) === latest).toBe(true);
});

test("unsupported and corrupt uploads cannot enable generation", async ({
  page,
}) => {
  await page.goto("/");
  const input = page.locator('input[type="file"]');
  for (const [name, mimeType, message] of [
    ["vector.svg", "image/svg+xml", /PNG, JPEG or WebP/],
    ["broken.png", "image/png", /Unable to read/],
  ] as const) {
    await input.setInputFiles({
      name,
      mimeType,
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUg==", "base64"),
    });
    await expect(
      page.getByRole("alert").filter({ hasText: message }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Generate Styles" }),
    ).toBeDisabled();
  }
});

test("mobile picker recommends both 2.6 variants, preserves a saved 2.5 choice and ignores unknown models", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.evaluate(() =>
    localStorage.setItem("photobooth-model", "gpt-image-2.5-flare"),
  );
  await page.reload();
  const picker = page.getByRole("combobox", { name: "Image model" });
  await expect(picker).toHaveText("gpt-image-2.5-flare");
  await expect(page.getByRole("combobox", { name: "Complexity" })).toHaveCount(
    0,
  );
  await picker.click();
  await expect(
    page.getByRole("group", { name: "Recommended" }).getByRole("option"),
  ).toHaveText(["gpt-image-2.6-sunburst", "gpt-image-2.6-flare"]);
  await page.getByRole("option", { name: "gpt-image-2.6-flare" }).click();
  await expect(page.getByRole("combobox", { name: "Complexity" })).toHaveText(
    "High",
  );
  await page.evaluate(() =>
    localStorage.setItem("photobooth-model", "unknown"),
  );
  await page.reload();
  await expect(picker).toHaveText("gpt-image-2.6-sunburst");
});

test("failed camera playback releases the live track and offers upload", async ({
  page,
}) => {
  await page.goto("/");
  const track = await page.evaluateHandle(() => {
    const stream = document.createElement("canvas").captureStream();
    MediaDevices.prototype.getUserMedia = async () => stream;
    HTMLVideoElement.prototype.play = async () => {
      throw new DOMException("Unable to play");
    };
    return stream.getVideoTracks()[0];
  });
  await page.getByRole("button", { name: "Start Camera" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: /Camera preview stopped/ }),
  ).toBeVisible();
  expect(await track.evaluate((video) => video.readyState)).toBe("ended");
  await expect(
    page.getByRole("button", { name: "Upload Photo" }),
  ).toBeVisible();
});

test("old stored portraits are removed without starting a new generation", async ({
  page,
}) => {
  const requests = await stubEdits(page);
  await page.goto("/");
  await page.evaluate(() =>
    sessionStorage.setItem(
      "photobooth.request",
      JSON.stringify({
        styleIds: ["knitted"],
        imageDataUrl: document.createElement("canvas").toDataURL(),
      }),
    ),
  );
  await page.goto("/results");
  await expect(page.getByText(/start from the home page/i)).toBeVisible();
  expect(
    await page.evaluate(() => sessionStorage.getItem("photobooth.request")),
  ).toBeNull();
  expect(requests).toHaveLength(0);
});

test("rapid clicks and history navigation consume the request only once", async ({
  page,
}) => {
  const requests = await stubEdits(page);
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles("public/icon.png");
  const generate = page.getByRole("button", { name: "Generate Styles" });
  await expect(generate).toBeEnabled();
  await generate.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(page.getByAltText("Knitted result")).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole("button", { name: "Upload Photo" }),
  ).toBeVisible();
  await page.goForward();
  await expect(page.getByText(/start from the home page/i)).toBeVisible();
  expect(requests).toHaveLength(1);
});

async function checkDownload(button: Locator, filename: string, bytes: Buffer) {
  const [download] = await Promise.all([
    button.page().waitForEvent("download"),
    button.click(),
  ]);
  expect(download.suggestedFilename()).toBe(filename);
  expect(await readFile(await download.path())).toEqual(bytes);
}

async function imageDataUrl(page: Page, format: string) {
  // Some browsers can decode WebP but cannot encode it with canvas.
  if (format === "webp") {
    return "data:image/webp;base64,UklGRkAAAABXRUJQVlA4WAoAAAAQAAAAAAAAAAAAQUxQSAIAAAAAAFZQOCAYAAAAMAEAnQEqAQABAAFAJiWkAANwAP79NmgA";
  }
  return page.evaluate(
    (type) => document.createElement("canvas").toDataURL(type),
    `image/${format}`,
  );
}

for (const [input, output] of [
  ["png", "png"],
  ["jpeg", "jpeg"],
  ["webp", "webp"],
  ["webp", "png"],
  ["jpeg", "webp"],
  ["png", "jpeg"],
] as const) {
  test(`card and preview download the exact ${output} result after a ${input} upload`, async ({
    page,
  }) => {
    await page.goto("/");
    const photo = await imageDataUrl(page, input);
    const result = await imageDataUrl(page, output);
    const requests = await stubEdits(page, result);
    await page.locator('input[type="file"]').setInputFiles({
      name: `photo.${input}`,
      mimeType: `image/${input}`,
      buffer: Buffer.from(photo.split(",")[1], "base64"),
    });
    await page.getByRole("button", { name: "Generate Styles" }).click();
    const filename = `knitted-portrait.${output}`;
    const bytes = Buffer.from(result.split(",")[1], "base64");
    const card = page.getByRole("article").filter({ hasText: "Knitted" });
    await checkDownload(
      card.getByRole("button", { name: "Download" }),
      filename,
      bytes,
    );
    expect(requests[0].imageDataUrl).toBe(photo);
    await card.getByRole("button", { name: "Knitted result" }).click();
    const preview = page.getByRole("dialog", { name: "Knitted preview" });
    await checkDownload(
      preview.getByRole("button", { name: "Download" }),
      filename,
      bytes,
    );
  });
}

test("download controls fit narrow result cards", async ({ page }) => {
  await stubEdits(page);
  await page.goto("/");
  await page.getByRole("button", { name: /^Watercolor/ }).click();
  await page.locator('input[type="file"]').setInputFiles("public/icon.png");
  await page.getByRole("button", { name: "Generate Styles" }).click();
  await expect(page.getByRole("button", { name: "Download" })).toHaveCount(3);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  for (const [width, fontSize] of [
    [768, 16],
    [390, 16],
    [320, 16],
    [320, 32],
  ] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = `${size}px`;
    }, fontSize);
    const clipped = await page
      .getByRole("article")
      .evaluateAll((cards) =>
        [document.documentElement, ...cards]
          .filter((element) => element.scrollWidth > element.clientWidth)
          .map((element) =>
            element === document.documentElement
              ? "page"
              : element.querySelector("p")?.textContent,
          ),
      );
    expect
      .soft(clipped, `Clipped at ${width}px with ${fontSize}px text`)
      .toEqual([]);
  }
  const card = page.getByRole("article").filter({ hasText: "Watercolor" });
  await checkDownload(
    card.getByRole("button", { name: "Download" }),
    "watercolor-portrait.png",
    await readFile("public/icon.png"),
  );
});
