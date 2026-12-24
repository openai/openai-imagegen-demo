import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { formatSseChunk } from "../../lib/sse";

async function openResults(page: Page, model = "gpt-image-2.6-flare") {
  await page.goto("/");
  await page.getByRole("combobox", { name: "Image model" }).click();
  await page.getByRole("option", { name: model, exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles("public/icon.png");

  // Control event timing without replacing the app's reader, state or dialog.
  const stream = await page.evaluateHandle(() => {
    const realFetch = window.fetch;
    const requests: string[][] = [];
    let writer: ReadableStreamDefaultController<Uint8Array>;
    window.fetch = async (input, init) => {
      if (input !== "/api/photobooth") return realFetch(input, init);
      requests.push(JSON.parse(String(init?.body)).styleIds);
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            writer = controller;
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    };
    return {
      requests,
      send(chunk: string) {
        writer.enqueue(new TextEncoder().encode(chunk));
      },
    };
  });
  await page.getByRole("button", { name: "Generate Styles" }).click();
  const requests = () => stream.evaluate((value) => value.requests);
  await expect.poll(requests).toHaveLength(1);
  const send = (name: string, data: Record<string, unknown> = {}) =>
    stream.evaluate(
      (value, chunk) => value.send(chunk),
      formatSseChunk(name, data),
    );
  return { requests, send };
}

async function images(page: Page) {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas context");
    return ["red", "blue", "green"].map((color) => {
      context.fillStyle = color;
      context.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL();
    });
  });
}

test("an open preview follows only the selected style and downloads exactly its final PNG", async ({
  page,
}) => {
  const { send } = await openResults(page);
  const [first, second, final] = await images(page);
  const styleId = "knitted";
  await send("style-partial", { styleId, imageDataUrl: first });
  const opener = page.getByRole("button", { name: "Knitted result" });
  await opener.click();
  const preview = page.getByAltText("Knitted full preview");
  const download = page
    .getByRole("dialog")
    .getByRole("button", { name: "Download" });
  await expect(preview).toHaveAttribute("src", first);
  await send("style-final", { styleId: "digital-art", imageDataUrl: second });
  await expect(page.getByAltText("Digital Art result")).toBeAttached();
  await expect(preview).toHaveAttribute("src", first);
  await expect(download).toHaveCount(0);
  await send("style-partial", { styleId, imageDataUrl: second });
  await expect(preview).toHaveAttribute("src", second);
  await send("style-final", { styleId, imageDataUrl: final });
  await send("session-complete");
  await expect(preview).toHaveAttribute("src", final);
  const file = page.waitForEvent("download");
  await download.click();
  const result = await file;
  expect(result.suggestedFilename()).toBe("knitted-portrait.png");
  expect(await readFile(await result.path())).toEqual(
    Buffer.from(final.split(",")[1], "base64"),
  );
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
});

test("a failed preview restores keyboard focus and retry never reopens it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { send, requests } = await openResults(page);
  const [draft, final] = await images(page);
  const styleId = "knitted";
  await send("style-final", { styleId: "digital-art", imageDataUrl: final });
  await send("style-partial", { styleId, imageDataUrl: draft });
  const opener = page.getByRole("button", { name: "Knitted result" });
  await opener.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await send("style-error", { styleId, message: "Try again" });
  await expect(dialog).toBeHidden();
  await expect(opener).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again" })).toBeFocused();
  await send("session-complete");
  await page.getByRole("button", { name: "Retry failed styles" }).click();
  await expect
    .poll(requests)
    .toEqual([["knitted", "digital-art"], ["knitted"]]);
  await send("style-final", { styleId, imageDataUrl: final });
  await send("session-complete");
  await expect(opener).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test("retirement guidance follows selection and uses the error code on results", async ({
  page,
}) => {
  const { send } = await openResults(page, "gpt-image-2");
  await send("session-error", {
    code: "model_unavailable",
    message: "Choose another model",
  });
  await expect(page.getByText("Choose another model")).toHaveCount(1);
  const guide = page.getByRole("link", { name: "Migration guide" });
  await expect(guide).toHaveAttribute(
    "href",
    /deprecations#2026-11-10-gpt-image-2$/,
  );
  await page.getByRole("button", { name: "Create another set" }).click();
  await expect(page.getByRole("combobox", { name: "Image model" })).toHaveText(
    "gpt-image-2",
  );
  await expect(
    page.getByRole("status").filter({ hasText: "February 10, 2027" }),
  ).toBeVisible();
  await page.getByRole("combobox", { name: "Image model" }).click();
  await page.getByRole("option", { name: "gpt-image-2.6-flare" }).click();
  await expect(guide).toHaveCount(0);
});

test("a later camera grant supersedes an earlier pending request", async ({
  page,
}) => {
  await page.goto("/");
  const cameras = await page.evaluateHandle(() => {
    const requests = [0, 1].map(() => ({
      stream: document.createElement("canvas").captureStream(),
      permission: Promise.withResolvers<MediaStream>(),
    }));
    let index = 0;
    MediaDevices.prototype.getUserMedia = () =>
      requests[index++].permission.promise;
    return requests;
  });
  const start = page.getByRole("button", { name: "Start Camera" });
  await start.click();
  await start.click();
  await cameras.evaluate(([, current]) =>
    current.permission.resolve(current.stream),
  );
  await expect(page.locator("video")).toBeVisible();
  await cameras.evaluate(([old]) => old.permission.resolve(old.stream));
  const tracks = () =>
    cameras.evaluate((items) =>
      items.map(({ stream }) => stream.getVideoTracks()[0].readyState),
    );
  await expect.poll(tracks).toEqual(["ended", "live"]);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(tracks).toEqual(["ended", "ended"]);
});

test("a late model denial leaves completed downloads and clears guidance on retry", async ({
  page,
}) => {
  const { send, requests } = await openResults(page);
  const [final] = await images(page);
  await send("style-final", { styleId: "knitted", imageDataUrl: final });
  await send("style-error", {
    styleId: "digital-art",
    code: "model_unavailable",
    message: "Choose another model",
  });
  await send("session-complete");
  const help = page.getByRole("link", { name: "Model availability" });
  await expect(help).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Download" })).toHaveCount(1);
  await page.getByRole("button", { name: "Retry failed styles" }).click();
  await expect
    .poll(requests)
    .toEqual([["knitted", "digital-art"], ["digital-art"]]);
  await expect(help).toHaveCount(0);
  await send("style-final", { styleId: "digital-art", imageDataUrl: final });
  await send("session-complete");
  await expect(page.getByRole("button", { name: "Download" })).toHaveCount(2);
});

test("an undecodable final can be retried without losing a completed sibling", async ({
  page,
}) => {
  const { send, requests } = await openResults(page);
  const [valid] = await images(page);
  await send("style-final", {
    styleId: "knitted",
    imageDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==",
  });
  await send("style-final", { styleId: "digital-art", imageDataUrl: valid });
  await send("session-complete");
  await expect(page.getByText(/Unable to display the final/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Download" })).toHaveCount(1);
  await page.getByRole("button", { name: "Retry failed styles" }).click();
  await expect
    .poll(requests)
    .toEqual([["knitted", "digital-art"], ["knitted"]]);
  await send("style-final", { styleId: "knitted", imageDataUrl: valid });
  await send("session-complete");
  await expect(page.getByRole("button", { name: "Download" })).toHaveCount(2);
});
