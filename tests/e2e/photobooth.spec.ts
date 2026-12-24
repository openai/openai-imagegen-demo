import { expect, test } from "@playwright/test";
import { formatSseChunk } from "../../lib/sse";
import type { PhotoboothRequestPayload } from "../../types/photobooth";

test("mobile capture releases the camera and resets the photo", async ({
  page,
}) => {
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
    await page.getByRole("button", { name: `${style} result` }).click();
    const dialog = page.getByRole("dialog", { name: `${style} preview` });
    await expect(
      dialog.getByRole("button", { name: "Download" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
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
      imageDataUrl: `data:image/png;base64,${"a".repeat(17 * 1024 * 1024)}`,
      styleIds: [],
    },
  });
  expect(response.status()).toBe(400);
  expect(await response.json()).toEqual({
    error: { message: "At least one valid styleId is required" },
  });
});
