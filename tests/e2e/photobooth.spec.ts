import { expect, test } from "@playwright/test";
import { formatSseChunk } from "../../lib/sse";
import type { PhotoboothRequestPayload } from "../../types/photobooth";
import { largeImage as makeLargeImage } from "../image-fixture";

test("mobile capture releases the camera and resets the photo", async ({
  page,
  browserName,
  baseURL,
}) => {
  if (browserName === "webkit") {
    await page.context().grantPermissions(["camera"], { origin: baseURL });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Start Camera" }).click();
  const video = page.locator("video");
  await expect
    .poll(() =>
      video.evaluate((element: HTMLVideoElement) => element.readyState),
    )
    .toBeGreaterThanOrEqual(2);
  const track = await video.evaluateHandle(
    (element: HTMLVideoElement) =>
      (element.srcObject as MediaStream).getVideoTracks()[0],
  );

  await page.getByRole("button", { name: "Capture photo" }).click();
  await expect(page.getByAltText("Selected portrait")).toBeVisible();
  await expect
    .poll(() => track.evaluate((value) => value.readyState))
    .toBe("ended");
  const generate = page.getByRole("button", { name: "Generate Styles" });
  await expect(generate).toBeEnabled();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(generate).toBeDisabled();
});

test("uploading while camera access is pending releases the late stream", async ({
  page,
}) => {
  await page.goto("/");
  const pending = await page.evaluateHandle(() => {
    const stream = document.createElement("canvas").captureStream();
    const camera = Promise.withResolvers<MediaStream>();
    const started = Promise.withResolvers<void>();
    // WebKit can recreate the navigator.mediaDevices wrapper between calls.
    MediaDevices.prototype.getUserMedia = () => {
      started.resolve();
      return camera.promise;
    };
    return { camera, started, stream };
  });
  await page.getByRole("button", { name: "Start Camera" }).click();
  await pending.evaluate(({ started }) => started.promise);
  await page.locator('input[type="file"]').setInputFiles("public/icon.png");
  await expect(page.getByAltText("Selected portrait")).toBeVisible();
  await pending.evaluate(({ camera, stream }) => camera.resolve(stream));
  await expect
    .poll(() =>
      pending.evaluate(({ stream }) => stream.getVideoTracks()[0].readyState),
    )
    .toBe("ended");
  await expect(page.getByAltText("Selected portrait")).toBeVisible();
});

test("upload a photo, retry just the failed style and preview both results", async ({
  page,
}) => {
  const requests: PhotoboothRequestPayload[] = [];
  await page.route("**/api/photobooth", async (route) => {
    const payload: PhotoboothRequestPayload = route.request().postDataJSON();
    requests.push(payload);
    const events = payload.styleIds.map((styleId) =>
      styleId === "digital-art" && requests.length === 1
        ? formatSseChunk("style-error", { styleId, message: "Please retry" })
        : formatSseChunk("style-final", {
            styleId,
            imageDataUrl: payload.imageDataUrl,
          }),
    );
    await route.fulfill({
      contentType: "text/event-stream",
      body: events.join("") + formatSseChunk("session-complete", {}),
    });
  });

  await page.goto("/");
  const generate = page.getByRole("button", { name: "Generate Styles" });
  await expect(generate).toBeDisabled();
  await page.getByRole("combobox", { name: "Image model" }).click();
  await page.getByRole("option", { name: "gpt-image-2.6-flare" }).click();
  await page.getByRole("combobox", { name: "Complexity" }).click();
  await page.getByRole("option", { name: "Medium" }).click();
  await page.locator('input[type="file"]').setInputFiles("public/icon.png");
  await generate.click();

  await expect(page.getByText("Please retry")).toBeVisible();
  await expect(page.getByAltText("Knitted result")).toBeVisible();
  await page.getByRole("button", { name: "Retry failed styles" }).click();
  await expect(page.getByAltText("Digital Art result")).toBeVisible();
  expect(requests.map(({ styleIds }) => styleIds)).toEqual([
    ["knitted", "digital-art"],
    ["digital-art"],
  ]);
  for (const request of requests) {
    expect(request).toMatchObject({
      model: "gpt-image-2.6-flare",
      complexity: "medium",
      imageDataUrl: expect.stringMatching(/^data:image\/png;base64,/),
    });
  }

  for (const style of ["Knitted", "Digital Art"]) {
    const preview = page.getByRole("button", { name: `${style} result` });
    await preview.click();
    const dialog = page.getByRole("dialog", { name: `${style} preview` });
    const download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download" }).click();
    expect((await download).suggestedFilename()).toBe(
      `${style.toLowerCase().replace(" ", "-")}-portrait.png`,
    );
    if (style === "Knitted") {
      await page.keyboard.press("Escape");
    } else {
      await page.mouse.click(1, 1);
    }
    await expect(dialog).toBeHidden();
    await expect(preview).toBeFocused();
  }
});

test("the API checks the request origin and media type before processing uploads", async ({
  request,
  baseURL,
}) => {
  const endpoint = "/api/photobooth";
  const foreign = await request.post(endpoint, {
    headers: { origin: "https://unrelated.example" },
    data: {},
  });
  expect(foreign.status()).toBe(403);
  const unsupported = await request.post(endpoint, {
    headers: { origin: String(baseURL), "content-type": "text/plain" },
    data: "{}",
  });
  expect(unsupported.status()).toBe(415);
  const conflicting = await request.post(endpoint, {
    headers: {
      origin: "https://unrelated.example",
      referer: `${baseURL}/results`,
    },
    data: {},
  });
  expect(conflicting.status()).toBe(403);
  const lookalike = await request.post(endpoint, {
    headers: { origin: String(baseURL), "content-type": "application/jsonp" },
    data: "{}",
  });
  expect(lookalike.status()).toBe(415);
  const fallback = await request.get(endpoint, {
    headers: { referer: `${baseURL}/results` },
  });
  expect(fallback.status()).toBe(200);
  expect((await fallback.json()).styles[0]).not.toHaveProperty("prompt");
});

test("large uploads reach the API route intact", async ({
  request,
  baseURL,
}) => {
  // Invalid styles let us check the JSON was parsed all the way to the end
  // without sending an image to OpenAI.
  const response = await request.post("/api/photobooth", {
    headers: { origin: String(baseURL) },
    data: {
      imageDataUrl: makeLargeImage(),
      styleIds: [],
    },
  });
  expect(response.status()).toBe(400);
  expect(await response.json()).toEqual({
    error: { message: "At least one valid styleId is required" },
  });
});
