import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { NextRequest } from "next/server";
import { POST } from "../app/api/photobooth/route";
import { DEFAULT_IMAGE_MODEL } from "../lib/image-models";
import { formatSseChunk, readSse } from "../lib/sse";
import { streamImagegenStyles } from "../services/imagegen-api";
import { imageDataUrl, png } from "./image-fixture";

const marker = "private-provider-detail";

const styleIds = ["knitted", "digital-art", "watercolor"];
const success = () => Response.json({ data: [{ b64_json: png }] });
const encoder = new TextEncoder();
const headers = { "Content-Type": "text/event-stream" };

function mockEdits(
  t: TestContext,
  respond: (signal: AbortSignal, index: number) => Response | Promise<Response>,
) {
  const key = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = marker;
  t.after(() => {
    if (key === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = key;
  });
  let index = 0;
  return t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init: RequestInit) => {
      assert.ok(init.signal);
      return respond(init.signal, index++);
    },
  );
}

async function generate(signal?: AbortSignal) {
  const response = await POST(
    new NextRequest("http://localhost/api/photobooth", {
      method: "POST",
      headers: {
        origin: "http://localhost",
        "content-type": "application/json",
      },
      signal,
      body: JSON.stringify({ imageDataUrl, styleIds }),
    }),
  );
  assert.equal(response.status, 200);
  return response;
}

function byteStream(text: string) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of encoder.encode(text)) {
        controller.enqueue(Uint8Array.of(byte));
        controller.enqueue(new Uint8Array());
      }
      controller.close();
    },
  });
}

test("SSE framing preserves UTF-8 and multiline data at every byte boundary", async () => {
  const text =
    "\uFEFF: café\r\revent: preview\r\ndata: 東京\rdata: 🌅\n\nevent: last\ndata: ok";
  const bytes = encoder.encode(text);
  for (let split = 0; split <= bytes.length; split++) {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.slice(0, split));
        c.enqueue(bytes.slice(split));
        c.close();
      },
    });
    assert.deepEqual(await Array.fromAsync(readSse(stream)), [
      { eventName: "preview", data: "東京\n🌅" },
      { eventName: "last", data: "ok" },
    ]);
    assert.equal(stream.locked, false);
  }
});

test("SSE data preserves indentation and empty fields across byte boundaries", async () => {
  const source = byteStream(
    "event: preview\ndata:   first\ndata\ndata:\tsecond: value\n\nevent:\ndata: last\n\n",
  );
  assert.deepEqual(await Array.fromAsync(readSse(source)), [
    { eventName: "preview", data: "  first\n\n\tsecond: value" },
    { eventName: "message", data: "last" },
  ]);
});

test("SSE distinguishes missing data from empty data and preserves event names", async () => {
  const source = byteStream(
    "event: ignored\nData: wrong case\ndata : wrong field\n\n" +
      "event: preview\nevent\ndata\n\n" +
      "event: old\nevent:\ndata:\n\n" +
      "event:  preview:one \ndata: x \n\n",
  );
  assert.deepEqual(await Array.fromAsync(readSse(source)), [
    { eventName: "message", data: "" },
    { eventName: "message", data: "" },
    { eventName: " preview:one ", data: "x " },
  ]);
});

test("upstream SSE media type ignores case, whitespace and parameters", async (t) => {
  const partial = formatSseChunk("image_edit.partial_image", { b64_json: png });
  const final = formatSseChunk("image_edit.completed", { b64_json: png });
  mockEdits(
    t,
    () =>
      new Response(partial + final, {
        headers: { "Content-Type": "Text/Event-Stream ; Charset=UTF-8" },
      }),
  );
  const body = await (await generate()).text();
  assert.equal(body.match(/event: style-partial/g)?.length, styleIds.length);
  assert.equal(body.match(/event: style-final/g)?.length, styleIds.length);
});

test("mentioning text/event-stream in a JSON parameter does not select SSE", async (t) => {
  mockEdits(t, () =>
    Response.json(
      { data: [{ b64_json: png }] },
      {
        headers: {
          "Content-Type": 'application/json; profile="text/event-stream"',
        },
      },
    ),
  );
  const body = await (await generate()).text();
  assert.equal(body.match(/event: style-final/g)?.length, styleIds.length);
});

for (const ending of ["\n", "\r\n", "\r"]) {
  test(`server and client handle bytewise ${JSON.stringify(ending)} events`, async (t) => {
    const partial = formatSseChunk("image_edit.partial_image", {
      b64_json: png,
    });
    const final = formatSseChunk("image_edit.completed", { b64_json: png });
    const stream = (data: string) =>
      new Response(byteStream(data.replaceAll("\n", ending)), { headers });
    const edits = mockEdits(t, () => stream(partial + final));
    const events = await (await generate()).text();
    assert.equal(events.match(/event: style-partial/g)?.length, 3);
    assert.equal(events.match(/event: style-final/g)?.length, 3);
    assert.match(events, /event: session-complete/);
    edits.mock.restore();
    t.mock.method(globalThis, "fetch", () => stream(events));
    const finals: string[] = [];
    await streamImagegenStyles({
      model: DEFAULT_IMAGE_MODEL,
      imageDataUrl,
      styleIds: ["knitted", "digital-art", "watercolor"],
      onEvent: (name, payload) => {
        if (name === "style-final") finals.push(String(payload.styleId));
      },
    });
    assert.deepEqual(finals.sort(), [...styleIds].sort());
  });
}

test("the route accepts a padded final after nonterminal [DONE] text", async (t) => {
  const stream =
    "data: [DONE] extra\n\ndata\ndata: [DONE]\n\n" +
    formatSseChunk(" image_edit.completed\t", { b64_json: png });
  mockEdits(t, () => new Response(byteStream(stream), { headers }));
  const result = await (await generate()).text();
  assert.equal(result.match(/event: style-final/g)?.length, styleIds.length);
});

test("the client trims event names without changing payload strings", async (t) => {
  const message = "  Please retry\t";
  const events =
    formatSseChunk("\tstyle-error ", { styleId: "knitted", message }) +
    formatSseChunk(" session-complete ", {});
  t.mock.method(globalThis, "fetch", () => new Response(events, { headers }));
  const received: unknown[] = [];
  await streamImagegenStyles({
    model: DEFAULT_IMAGE_MODEL,
    imageDataUrl,
    styleIds: ["knitted"],
    onEvent: (name, payload) => received.push([name, payload]),
  });
  assert.deepEqual(received, [
    ["style-error", { styleId: "knitted", message }],
    ["session-complete", {}],
  ]);
});

const modelError = { code: "model_not_found", message: marker };
const credentials = { code: "invalid_api_key", message: marker };
const denials: Record<string, () => Response> = {
  "HTTP model": () => Response.json({ error: modelError }, { status: 404 }),
  "forbidden model": () =>
    Response.json({ error: modelError }, { status: 403 }),
  "invalid model parameter": () =>
    Response.json(
      { error: { code: "invalid_value", param: "model", message: marker } },
      { status: 400 },
    ),
  "regional restriction": () =>
    Response.json(
      { error: { code: "data_residency_mismatch", message: marker } },
      { status: 403 },
    ),
  "JSON error in successful response": () =>
    Response.json({ type: "error", ...modelError }),
  "streamed credentials": () =>
    new Response(formatSseChunk("error", credentials), { headers }),
  "padded streamed credentials": () =>
    new Response(byteStream(formatSseChunk(" error\t", credentials)), {
      headers,
    }),
  "nested credentials": () =>
    new Response(formatSseChunk("error", { error: credentials }), { headers }),
  "CR-only model denial": () =>
    new Response(
      byteStream(
        formatSseChunk("error", { error: modelError }).replaceAll("\n", "\r"),
      ),
      { headers },
    ),
};

for (const [name, denial] of Object.entries(denials)) {
  test(`${name} stops queued edits and hides upstream text`, async (t) => {
    const edits = mockEdits(t, denial);
    const text = await (await generate()).text();
    assert.equal(edits.mock.callCount(), 1);
    assert.match(text, /event: session-error/);
    assert.doesNotMatch(text, /session-complete|private-provider-detail/);
    if (name.includes("model")) assert.match(text, /model_unavailable/);
  });
}

test("unknown failures and prompt rejections stay local to one style", async (t) => {
  mockEdits(t, (_signal, index) => {
    if (index === 0)
      return Response.json(
        { error: { code: "invalid_value", param: "prompt", message: marker } },
        { status: 400 },
      );
    if (index === 1) throw new Error(marker);
    return success();
  });
  const text = await (await generate()).text();
  assert.doesNotMatch(text, /session-error|private-provider-detail/);
  assert.equal(text.match(/event: style-error/g)?.length, 2);
  assert.equal(text.match(/event: style-final/g)?.length, 1);
  assert.match(text, /event: session-complete/);
});

for (const status of [401, 403]) {
  test(`HTTP ${status} just before the deadline blocks queued edits even with a stalled body`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const pending = Promise.withResolvers<Response>();
    const edits = mockEdits(t, (_signal, index) =>
      index ? success() : pending.promise,
    );
    const body = (await generate()).text();
    t.mock.timers.tick(4999);
    let cancelled = false;
    pending.resolve(
      new Response(
        new ReadableStream({
          cancel() {
            cancelled = true;
          },
        }),
        { status },
      ),
    );
    await flush();
    t.mock.timers.tick(5000);
    await flush();
    assert.equal(edits.mock.callCount(), 1);
    assert.ok(cancelled);
    assert.match(await body, /event: session-error/);
  });
}

test("a denial takes effect before upstream reader cleanup finishes", {
  timeout: 3000,
}, async (t) => {
  const cleanup = Promise.withResolvers<void>();
  t.after(() => cleanup.resolve());
  const edits = mockEdits(
    t,
    () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(
              encoder.encode(formatSseChunk("error", { error: modelError })),
            );
          },
          cancel() {
            return cleanup.promise;
          },
        }),
        { headers },
      ),
  );
  const text = await (await generate()).text();
  assert.equal(edits.mock.callCount(), 1);
  assert.match(text, /event: session-error/);
});

test("the deadline starts each remaining edit once and a late denial keeps the other results", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = Promise.withResolvers<Response>();
  const edits = mockEdits(t, (_signal, index) =>
    index ? success() : first.promise,
  );
  const body = (await generate()).text();
  t.mock.timers.tick(4999);
  await flush();
  assert.equal(edits.mock.callCount(), 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(edits.mock.callCount(), 3);
  first.resolve(Response.json({ error: modelError }, { status: 404 }));
  const text = await body;
  assert.equal(text.match(/event: style-final/g)?.length, 2);
  assert.match(text, /event: style-error/);
  assert.match(text, /model_unavailable/);
  assert.match(text, /event: session-complete/);
  assert.doesNotMatch(text, /private-provider-detail|session-error/);
});

test("a partial starts the other edits immediately and disconnect cancels all three", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new AbortController();
  const signals: AbortSignal[] = [];
  mockEdits(t, (signal, index) => {
    signals.push(signal);
    return new Response(
      new ReadableStream({
        start(c) {
          if (index === 0)
            c.enqueue(
              encoder.encode(
                formatSseChunk("image_edit.partial_image", {
                  b64_json: png,
                }),
              ),
            );
          signal.addEventListener("abort", () => c.error(signal.reason));
        },
      }),
      { headers },
    );
  });
  const body = (await generate(client.signal)).text();
  await flush();
  assert.equal(signals.length, 3);
  client.abort();
  const text = await body;
  assert.ok(signals.every((s) => s.aborted));
  assert.match(text, /style-partial/);
  assert.ok(text.indexOf("style-partial") < text.lastIndexOf("style-start"));
  assert.doesNotMatch(text, /style-error|session-complete/);
});

test("downstream cancellation while waiting prevents any further edits", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new AbortController();
  const delayed = Promise.withResolvers<Response>();
  const edits = mockEdits(t, () => delayed.promise);
  const response = await generate(client.signal);
  assert.ok(response.body);
  await response.body.cancel();
  assert.ok(edits.mock.calls[0].arguments[1]?.signal?.aborted);
  client.abort();
  t.mock.timers.tick(6000);
  delayed.resolve(success());
  await flush();
  assert.equal(edits.mock.callCount(), 1);
});

const stopMarkers = ["data: [DONE]", "data:  [DONE]", "data:\t[DONE] \t"];

test("malformed and premature terminal events never count as completion", async (t) => {
  const stream = async (text: string) => {
    const fetch = t.mock.method(
      globalThis,
      "fetch",
      () => new Response(text, { headers }),
    );
    try {
      await assert.rejects(
        streamImagegenStyles({
          model: DEFAULT_IMAGE_MODEL,
          imageDataUrl,
          styleIds: ["knitted"],
          onEvent: () => assert.fail("unexpected event"),
        }),
        /Invalid image|Missing final|Connection closed/,
      );
    } finally {
      fetch.mock.restore();
    }
  };
  await stream("event: session-complete\ndata: {");
  await stream("event: style-final\ndata: null\n\n");
  for (const stop of stopMarkers) {
    await stream(`${stop}\n\n${formatSseChunk("session-complete", {})}`);
  }
});

for (const stop of stopMarkers) {
  test(`the route ignores final images after ${JSON.stringify(stop)}`, async (t) => {
    const final = formatSseChunk("image_edit.completed", { b64_json: png });
    mockEdits(t, () => new Response(`${stop}\n\n${final}`, { headers }));
    const result = await (await generate()).text();
    assert.doesNotMatch(result, /style-final/);
    assert.match(result, /before a final image/);
  });
}

test("an edit batch keeps the original endpoint, project and credentials", async (t) => {
  const previous = {
    OPENAI_PROJECT_ID: process.env.OPENAI_PROJECT_ID,
    OPENAI_BASE_URL: process.env.OPENAI_BASE_URL,
  };
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  process.env.OPENAI_PROJECT_ID = "test-project";
  process.env.OPENAI_BASE_URL = "https://original.example/v1/";
  const edits = mockEdits(t, () => {
    process.env.OPENAI_BASE_URL = "https://changed.example";
    process.env.OPENAI_PROJECT_ID = "other";
    process.env.OPENAI_API_KEY = "changed";
    return success();
  });
  await (await generate()).text();
  assert.equal(edits.mock.callCount(), 3);
  for (const {
    arguments: [url, init],
  } of edits.mock.calls) {
    const headers = new Headers(init?.headers);
    assert.equal(url, "https://original.example/v1/images/edits");
    assert.equal(init?.redirect, "error");
    assert.equal(headers.get("Authorization"), `Bearer ${marker}`);
    assert.equal(headers.get("OpenAI-Project"), "test-project");
  }
});

test("invalid image fields and oversized errors never reach the client", async (t) => {
  mockEdits(t, (_signal, index) => {
    if (index === 0) return Response.json({ data: [{ b64_json: marker }] });
    if (index === 1)
      return new Response(
        formatSseChunk("image_edit.completed", {
          b64_json: png,
          output_format: marker,
        }),
        { headers },
      );
    return Response.json(
      { padding: marker.repeat(4000), error: modelError },
      { status: 403 },
    );
  });
  const text = await (await generate()).text();
  assert.doesNotMatch(text, /private-provider-detail|style-final/);
  assert.equal(text.match(/event: style-error/g)?.length, 3);
  assert.match(text, /access_denied/);
});

test("classify an HTTP error that arrives just before five seconds even if its body finishes later", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = Promise.withResolvers<Response>();
  const edits = mockEdits(t, (_signal, index) =>
    index ? success() : first.promise,
  );
  const result = (await generate()).text();
  t.mock.timers.tick(4999);
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  first.resolve(new Response(readable, { status: 404 }));
  await flush();
  t.mock.timers.tick(2);
  await flush();
  const writer = writable.getWriter();
  await writer.write(encoder.encode(JSON.stringify({ error: modelError })));
  await writer.close();
  const text = await result;
  assert.equal(edits.mock.callCount(), 1);
  assert.match(text, /model_unavailable/);
  assert.doesNotMatch(text, /session-complete/);
});

for (const transport of ["SSE", "JSON"]) {
  test(`${transport} accepts only the first terminal result for each requested style and rejects unsafe image URLs`, async (t) => {
    const forged = "javascript:alert(1)";
    const results = [
      { styleId: "unrequested", imageUrl: imageDataUrl },
      { styleId: "knitted", imageUrl: forged },
      { styleId: "knitted", imageUrl: imageDataUrl },
      { styleId: "anime", imageUrl: "https://example.com/photo" },
      { styleId: "digital-art", imageUrl: imageDataUrl },
      { styleId: "digital-art", imageUrl: forged },
      { styleId: "watercolor" },
    ];
    const body = [
      "event: unknown\ndata: not-json\n\n",
      formatSseChunk("style-partial", {
        styleId: "knitted",
        imageDataUrl: forged,
      }),
      ...results.map(({ styleId, imageUrl }) =>
        formatSseChunk("style-final", { styleId, imageDataUrl: imageUrl }),
      ),
      formatSseChunk("session-complete", {}),
    ].join("");
    const edits = t.mock.method(
      globalThis,
      "fetch",
      async (_url: unknown, _init?: RequestInit) =>
        transport === "SSE"
          ? new Response(body, { headers })
          : Response.json({ results }),
    );
    const events: unknown[] = [];
    await streamImagegenStyles({
      model: DEFAULT_IMAGE_MODEL,
      imageDataUrl,
      styleIds: ["knitted", "digital-art", "anime", "watercolor"],
      onEvent: (name, data) =>
        events.push([name, data.styleId, data.imageDataUrl]),
    });
    assert.equal(edits.mock.calls[0].arguments[1]?.redirect, "error");
    assert.deepEqual(events, [
      ["style-error", "knitted", undefined],
      ["style-error", "anime", undefined],
      ["style-final", "digital-art", imageDataUrl],
      ["style-error", "watercolor", undefined],
      ["session-complete", undefined, undefined],
    ]);
  });
}

test("malformed upstream previews do not hide a valid final image", async (t) => {
  const preview = formatSseChunk("image_edit.partial_image", {
    b64_json: "not-an-image",
  });
  const final = formatSseChunk("image_edit.completed", { b64_json: png });
  mockEdits(t, () => new Response(preview + final, { headers }));
  const response = await generate();
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  const events = await response.text();
  assert.doesNotMatch(events, /style-error|style-partial/);
  assert.equal(events.match(/event: style-final/g)?.length, styleIds.length);
});
