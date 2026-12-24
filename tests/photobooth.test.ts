import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { GET, POST } from "../app/api/photobooth/route";
import { DEFAULT_IMAGE_MODEL, IMAGE_MODELS } from "../lib/image-models";
import { normalizePhotoboothStyleIds } from "../lib/photobooth-style-utils";
import { formatSseChunk } from "../lib/sse";
import { streamImagegenStyles } from "../services/imagegen-api";
import {
  imageDataUrl,
  largeImage as makeLargeImage,
  png,
} from "./image-fixture";

const styleIds = ["knitted"] as const;
const complexityModels = [
  "gpt-image-2.6-sunburst",
  "gpt-image-2.6-flare",
] as const;
const complexities = ["low", "medium", "high"] as const;
const request = (body: unknown, signal?: AbortSignal) =>
  new NextRequest("http://localhost/api/photobooth", {
    method: "POST",
    signal,
    headers: { origin: "http://localhost", "content-type": "application/json" },
    body: JSON.stringify(body),
  });

test("origin check accepts the browser-facing loopback host and rejects foreign origins", async () => {
  for (const origin of ["http://127.0.0.1:3000", "https://unrelated.example"]) {
    const response = await GET(
      new NextRequest("http://localhost:3000/api/photobooth", {
        headers: {
          host: "127.0.0.1:3000",
          origin,
        },
      }),
    );
    assert.equal(
      response.status,
      origin.startsWith("http://127.0.0.1") ? 200 : 403,
    );
  }
});

test("reject malformed request bodies and unrecognized models before calling OpenAI", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected upstream request");
  });
  const previous = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  try {
    for (const body of [
      null,
      [],
      "invalid",
      { imageDataUrl, styleIds, model: "arbitrary-model" },
    ]) {
      const response = await POST(request(body));
      assert.equal(response.status, 400);
      assert.ok((await response.json()).error.message);
    }
    for (const model of [...complexityModels, undefined]) {
      for (const complexity of ["auto", "invalid", null, 1, {}, []]) {
        const response = await POST(
          request({ imageDataUrl, styleIds, model, complexity }),
        );
        assert.equal(response.status, 400);
        assert.match((await response.json()).error.message, /complexity/);
      }
    }
  } finally {
    if (previous === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
  }
});

test("disconnected requests close the stream and cancel outstanding edits", {
  timeout: 5000,
}, async (t) => {
  const previous = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  t.after(() => {
    if (previous === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
  });

  const started = Promise.withResolvers<AbortSignal>();
  const upstream = t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init?: RequestInit) => {
      const signal = init?.signal;
      assert.ok(signal);
      started.resolve(signal);
      return new Promise<Response>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      });
    },
  );
  const payload = { imageDataUrl, styleIds };
  const disconnected = await POST(request(payload, AbortSignal.abort()));
  assert.equal(await disconnected.text(), "");
  assert.equal(upstream.mock.callCount(), 0);

  const client = new AbortController();
  const response = await POST(request(payload, client.signal));
  const signal = await started.promise;
  client.abort();
  assert.ok(signal.aborted);
  const events = await response.text();
  assert.match(events, /event: style-start/);
  assert.doesNotMatch(events, /event: (style-error|session-complete)/);
});

test("route forwards each selected variant, defaults legacy requests, and detects incomplete upstream streams", async (t) => {
  const previous = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  let upstreamBody: Record<string, unknown> = {};
  let complete = true;
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init?: RequestInit) => {
      upstreamBody = JSON.parse(String(init?.body));
      return new Response(
        complete
          ? formatSseChunk("image_edit.completed", { b64_json: png })
          : formatSseChunk("image_edit.partial_image", {
              b64_json: png,
            }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  );
  try {
    for (const model of [...IMAGE_MODELS.map((entry) => entry.id), undefined]) {
      const response = await POST(request({ imageDataUrl, styleIds, model }));
      const events = await response.text();
      assert.equal(upstreamBody.model, model ?? DEFAULT_IMAGE_MODEL);
      assert.equal(upstreamBody.store, false);
      assert.equal(upstreamBody.stream, true);
      assert.equal(upstreamBody.partial_images, 2);
      assert.equal(upstreamBody.output_format, "png");
      assert.equal(upstreamBody.quality, "high");
      assert.equal(upstreamBody.size, "1024x1536");
      if (
        model === undefined ||
        complexityModels.some((entry) => entry === model)
      ) {
        assert.equal(upstreamBody.complexity, "high");
      } else {
        assert.equal(Object.hasOwn(upstreamBody, "complexity"), false);
      }
      assert.deepEqual(upstreamBody.images, [{ image_url: imageDataUrl }]);
      assert.match(events, /event: style-final/);
      assert.match(events, /event: session-complete/);
    }
    for (const { id: model } of IMAGE_MODELS) {
      for (const complexity of complexities) {
        const response = await POST(
          request({ imageDataUrl, styleIds, model, complexity }),
        );
        assert.equal(response.status, 200);
        assert.match(await response.text(), /event: style-final/);
        if (complexityModels.some((entry) => entry === model)) {
          assert.equal(upstreamBody.complexity, complexity);
        } else {
          assert.equal(Object.hasOwn(upstreamBody, "complexity"), false);
        }
      }
    }
    complete = false;
    const events = await (
      await POST(request({ imageDataUrl, styleIds }))
    ).text();
    assert.match(events, /event: style-error/);
    assert.match(events, /before a final image/);
    assert.doesNotMatch(events, /event: style-final/);
  } finally {
    if (previous === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
  }
});

test("client sends chosen model, handles split SSE events, and reports truncated/error responses", async (t) => {
  let body = "";
  const events: string[] = [];
  const encoder = new TextEncoder();
  let response = new Response(
    new ReadableStream({
      start(controller) {
        const text =
          formatSseChunk("style-final", { styleId: "knitted", imageDataUrl }) +
          formatSseChunk("session-complete", {});
        for (const character of text)
          controller.enqueue(encoder.encode(character));
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init?: RequestInit) => {
      body = String(init?.body);
      return response;
    },
  );
  const args = {
    imageDataUrl,
    styleIds: [...styleIds],
    model: DEFAULT_IMAGE_MODEL,
    onEvent: (event: string) => events.push(event),
  };
  await streamImagegenStyles(args);
  assert.equal(JSON.parse(body).model, "gpt-image-2.6-sunburst");
  assert.deepEqual(events, ["style-final", "session-complete"]);
  response = new Response(
    formatSseChunk("style-start", { styleId: "knitted" }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
  await assert.rejects(
    streamImagegenStyles(args),
    /Connection closed before generation finished/,
  );
  response = new Response(
    formatSseChunk("session-error", { message: "Upstream unavailable" }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
  await assert.rejects(streamImagegenStyles(args), /Upstream unavailable/);
  response = Response.json(
    { error: "Forbidden - invalid Origin/Referer" },
    { status: 403 },
  );
  await assert.rejects(
    streamImagegenStyles(args),
    /Forbidden - invalid Origin/,
  );
});

test("client sends complexity only for GPT Image 2.6 and defaults it to high", async (t) => {
  let body: Record<string, unknown> = {};
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return new Response(formatSseChunk("session-complete", {}), {
        headers: { "Content-Type": "text/event-stream" },
      });
    },
  );
  for (const { id: model } of IMAGE_MODELS) {
    for (const complexity of [...complexities, undefined]) {
      await streamImagegenStyles({
        model,
        complexity,
        imageDataUrl,
        styleIds: [...styleIds],
        onEvent: () => {},
      });
      assert.equal(body.model, model);
      if (complexityModels.some((entry) => entry === model)) {
        assert.equal(body.complexity, complexity ?? "high");
      } else {
        assert.equal(Object.hasOwn(body, "complexity"), false);
      }
    }
  }
});

test("invalid styles do not consume the selection limit", () => {
  assert.deepEqual(
    normalizePhotoboothStyleIds(["bad1", "bad2", "bad3", "bad4", "knitted"]),
    ["knitted"],
  );
});

test("a completed upstream image remains successful if its connection subsequently fails", async (t) => {
  const previous = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  const encoder = new TextEncoder();
  let reads = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            if (reads++ === 0) {
              controller.enqueue(
                encoder.encode(
                  formatSseChunk("image_edit.completed", {
                    b64_json: png,
                  }),
                ),
              );
            } else {
              controller.error(new TypeError("network error"));
            }
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      ),
  );
  try {
    const body = await (await POST(request({ imageDataUrl, styleIds }))).text();
    assert.match(body, /event: style-final/);
    assert.doesNotMatch(body, /event: style-error/);
    assert.match(body, /event: session-complete/);
  } finally {
    if (previous === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
  }
});

test("forwards image payloads larger than the former 16 MiB cap unchanged", async (t) => {
  const previous = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  const largeImage = makeLargeImage();
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init?: RequestInit) => {
      assert.deepEqual(JSON.parse(String(init?.body)).images, [
        { image_url: largeImage },
      ]);
      return new Response(
        formatSseChunk("image_edit.completed", { b64_json: png }),
        {
          headers: { "Content-Type": "text/event-stream" },
        },
      );
    },
  );
  try {
    const response = await POST(
      request({ imageDataUrl: largeImage, styleIds }),
    );
    assert.equal(response.status, 200);
    assert.match(await response.text(), /event: style-final/);
  } finally {
    if (previous === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
  }
});

test("client treats session completion as terminal and cancels the reader", async (t) => {
  const encoder = new TextEncoder();
  for (const trailingEvent of [false, true]) {
    let reads = 0;
    let cancelled = false;
    const events: string[] = [];
    const response = new Response(
      new ReadableStream(
        {
          pull(controller) {
            if (reads++ > 0) {
              controller.error(new TypeError("late network error"));
              return;
            }
            const body =
              formatSseChunk("style-final", {
                styleId: "knitted",
                imageDataUrl,
              }) +
              formatSseChunk("session-complete", {}) +
              (trailingEvent
                ? formatSseChunk("session-error", {
                    message: "late server error",
                  })
                : "");
            controller.enqueue(encoder.encode(body));
          },
          cancel() {
            cancelled = true;
          },
        },
        { highWaterMark: 0 },
      ),
      { headers: { "Content-Type": "text/event-stream" } },
    );
    t.mock.method(globalThis, "fetch", async () => response);
    await streamImagegenStyles({
      model: DEFAULT_IMAGE_MODEL,
      imageDataUrl,
      styleIds: [...styleIds],
      onEvent: (event) => events.push(event),
    });
    assert.deepEqual(events, ["style-final", "session-complete"]);
    assert.equal(reads, 1);
    assert.equal(cancelled, true);
  }
});

test("configured origins allow paths and reject credentials, invalid hosts and opaque sources", async (t) => {
  const previous = process.env.NEXT_PUBLIC_APP_URL;
  t.after(() => {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = previous;
  });
  process.env.NEXT_PUBLIC_APP_URL = "https://demo.example/booth/";
  const check = async (headers: Record<string, string>, expected: number) => {
    const response = await GET(
      new NextRequest("http://localhost:3100/api/photobooth", { headers }),
    );
    assert.equal(response.status, expected);
  };
  await check({ origin: "https://demo.example" }, 200);
  await check({ origin: "http://localhost:8081", host: "localhost:8081" }, 403);
  await check(
    { origin: "http://example.invalid", host: "example.invalid" },
    403,
  );
  await check({ origin: "null", referer: "https://demo.example/results" }, 403);
  await check({ referer: "https://user@demo.example/results" }, 403);
  await check({ referer: "blob:https://demo.example/portrait" }, 403);
  await check({ host: "[::1]:3100", origin: "http://[::1]:3100" }, 200);
  for (const host of [
    "localhost@elsewhere.example",
    "elsewhere.example/path",
    "elsewhere.example#localhost",
    "elsewhere.example\\other",
    "invalid:port",
  ]) {
    await check({ host, origin: "http://elsewhere.example" }, 400);
  }
});

test("reject spoofed formats, broken encoding and oversized image URLs before generation", async (t) => {
  const edits = t.mock.method(globalThis, "fetch", async () => new Response());
  for (const invalid of [
    "data:image/png;base64,",
    imageDataUrl.slice(0, -1),
    imageDataUrl.replace("png", "jpeg"),
    "data:image/png;base64,PHN2ZyBvbmxvYWQ9IjEiLz4=",
    imageDataUrl.replace("png", "svg+xml"),
    "https://example.com/input",
    imageDataUrl.replace("base64,", "base64,===="),
    imageDataUrl.replace("base64,", "base64,\n"),
  ]) {
    const response = await POST(request({ imageDataUrl: invalid, styleIds }));
    assert.equal(response.status, 400);
  }
  const response = await POST(
    request({ imageDataUrl: "x".repeat(20 * 1024 * 1024 + 1), styleIds }),
  );
  assert.equal(response.status, 413);
  assert.equal(edits.mock.callCount(), 0);
});

test("chunked uploads over the body limit cancel the reader before EOF", async () => {
  let cancelled = false;
  const chunk = new Uint8Array(1024 * 1024).fill(32);
  let remaining = 23;
  const body = new ReadableStream({
    pull(controller) {
      if (!remaining--) return controller.close();
      controller.enqueue(chunk);
    },
    cancel() {
      cancelled = true;
    },
  });
  const req = new NextRequest("http://localhost/api/photobooth", {
    method: "POST",
    headers: { origin: "http://localhost", "content-type": "application/json" },
    body,
    duplex: "half",
  });
  const response = await POST(req);
  assert.equal(response.status, 413);
  assert.equal(cancelled, true);
});
