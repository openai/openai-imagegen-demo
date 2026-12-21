import { NextRequest } from "next/server";
import {
  OPENAI_IMAGE_OUTPUT_FORMAT,
  OPENAI_IMAGE_OUTPUT_REQUIREMENTS,
  OPENAI_IMAGE_PARTIAL_IMAGES,
  OPENAI_IMAGE_QUALITY,
  OPENAI_IMAGE_SIZE,
} from "@/lib/constants";
import { normalizePhotoboothStyleIds } from "@/lib/photobooth-style-utils";
import {
  findPhotoboothStyle,
  PHOTOBOOTH_STYLES,
  type PhotoboothStyleId,
} from "@/lib/photobooth-styles";
import { formatSseChunk, parseSseChunk } from "@/lib/sse";
import {
  DEFAULT_IMAGE_COMPLEXITY,
  DEFAULT_IMAGE_MODEL,
  imageModelAccessError,
  isImageComplexity,
  isImageModelId,
  supportsImageComplexity,
  type ImageComplexity,
  type ImageModelId,
} from "@/lib/image-models";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

type RequestPayload = {
  model?: unknown;
  complexity?: unknown;
  imageDataUrl?: unknown;
  styleIds?: unknown;
};

type EmitFn = (event: string, data: Record<string, unknown>) => Promise<void>;

type StreamPayload = Record<string, unknown>;

class AccessError extends Error {}

function editError(model: ImageModelId, payload: StreamPayload | null, status?: number) {
  const error = (payload?.error ?? payload) as StreamPayload | null;
  if (status === 401) return new AccessError("Check the API credentials for this project.");
  if (error?.code === "data_residency_mismatch") {
    return new AccessError("Check the regional endpoint for this project.");
  }
  if (
    error?.code === "model_not_found" ||
    (error?.code === "invalid_value" && error.param === "model")
  ) {
    return new AccessError(imageModelAccessError(model).message);
  }
  const fallback = status ? `OpenAI request failed (${status}).` : "OpenAI stream error.";
  return new Error(typeof error?.message === "string" && error.message ? error.message : fallback);
}

type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; message: string; status: number };

function isImageDataUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.startsWith("data:image/") &&
    value.includes(";base64,")
  );
}

async function readJsonPayload(
  request: NextRequest,
): Promise<ValidationResult<RequestPayload>> {
  try {
    const value: unknown = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { ok: false, message: "Request body must be a JSON object", status: 400 };
    }
    return {
      ok: true,
      value: value as RequestPayload,
    };
  } catch {
    return {
      ok: false,
      message: "Invalid request body",
      status: 400,
    };
  }
}

function toDataUrl(base64: string, outputFormat?: unknown): string {
  const format =
    typeof outputFormat === "string" && outputFormat.trim()
      ? outputFormat.trim().toLowerCase()
      : "png";
  const normalized = format === "jpg" ? "jpeg" : format;
  return `data:image/${normalized};base64,${base64}`;
}

async function relayOpenAiSseChunk(
  chunk: string,
  styleId: PhotoboothStyleId,
  model: ImageModelId,
  emit: EmitFn,
) {
  const parsed = parseSseChunk(chunk);
  if (!parsed || parsed.data === "[DONE]") return;

  const { eventName, data } = parsed;
  let payload: StreamPayload;
  try {
    payload = JSON.parse(data) as StreamPayload;
  } catch {
    payload = { message: data };
  }

  const eventType =
    typeof payload.type === "string" ? payload.type : eventName;

  if (eventType === "image_edit.partial_image") {
    const b64 = payload.b64_json;
    if (typeof b64 === "string" && b64) {
      await emit("style-partial", {
        styleId,
        imageDataUrl: toDataUrl(b64, payload.output_format),
        partialIndex:
          typeof payload.partial_image_index === "number"
            ? payload.partial_image_index
            : null,
      });
    }
  } else if (eventType === "image_edit.completed") {
    const b64 = payload.b64_json;
    if (typeof b64 === "string" && b64) {
      await emit("style-final", {
        styleId,
        imageDataUrl: toDataUrl(b64, payload.output_format),
      });
      return true;
    }
  } else if (eventType === "error" || eventName === "error") {
    throw editError(model, payload);
  }
}

async function relayOpenAiStream(
  stream: ReadableStream<Uint8Array>,
  styleId: PhotoboothStyleId,
  model: ImageModelId,
  emit: EmitFn
) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r/g, "");

      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const chunk = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        if (await relayOpenAiSseChunk(chunk, styleId, model, emit)) return;

        boundary = buffer.indexOf("\n\n");
      }
    }

    buffer += decoder.decode();
    const remaining = buffer.trim();
    if (remaining) {
      await relayOpenAiSseChunk(remaining, styleId, model, emit);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function isAbortError(error: unknown) {
  if (error instanceof DOMException) {
    return error.name === "AbortError";
  }
  return error instanceof Error && error.name === "AbortError";
}

function imageEditsConnection(apiKey: string) {
  const endpointBase =
    process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1";
  const endpoint = `${endpointBase.replace(/\/$/, "")}/images/edits`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };

  const organization = process.env.OPENAI_ORG_ID?.trim();
  if (organization) {
    headers["OpenAI-Organization"] = organization;
  }
  const project = process.env.OPENAI_PROJECT_ID?.trim();
  if (project) {
    headers["OpenAI-Project"] = project;
  }
  return { endpoint, headers };
}

async function runStyleEdit(
  styleId: PhotoboothStyleId,
  model: ImageModelId,
  complexity: ImageComplexity | undefined,
  imageDataUrl: string,
  { endpoint, headers }: ReturnType<typeof imageEditsConnection>,
  emit: EmitFn,
  signal: AbortSignal
) {
  const style = findPhotoboothStyle(styleId);
  if (!style) return;

  await emit("style-start", {
    styleId: style.id,
    label: style.label,
  });
  signal.throwIfAborted();
  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    signal: AbortSignal.any([signal, AbortSignal.timeout(240_000)]),
    body: JSON.stringify({
      model,
      ...(complexity !== undefined ? { complexity } : {}),
      prompt: `${style.prompt}\n\n${OPENAI_IMAGE_OUTPUT_REQUIREMENTS}`,
      images: [{ image_url: imageDataUrl }],
      size: OPENAI_IMAGE_SIZE,
      quality: OPENAI_IMAGE_QUALITY,
      output_format: OPENAI_IMAGE_OUTPUT_FORMAT,
      stream: true,
      partial_images: OPENAI_IMAGE_PARTIAL_IMAGES,
    }),
  });

  if (!response.ok) {
    throw editError(model, await response.json().catch(() => null), response.status);
  }

  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("text/event-stream") && response.body) {
    let receivedFinal = false;
    await relayOpenAiStream(response.body, style.id, model, async (event, data) => {
      if (event === "style-final") receivedFinal = true;
      await emit(event, data);
    });
    if (!receivedFinal) throw new Error("Image stream ended before a final image was returned.");
    return;
  }

  const payload = (await response.json()) as {
    data?: Array<{ b64_json?: string; output_format?: string }>;
  };
  const first = payload.data?.[0];
  if (typeof first?.b64_json === "string" && first.b64_json) {
    await emit("style-final", {
      styleId: style.id,
      imageDataUrl: toDataUrl(first.b64_json, first.output_format),
    });
    return;
  }
  throw new Error("No image was returned for this style.");
}

export async function POST(request: NextRequest) {
  const bodyResult = await readJsonPayload(request);
  if (!bodyResult.ok) {
    return Response.json(
      { error: { message: bodyResult.message } },
      { status: bodyResult.status }
    );
  }
  const payload = bodyResult.value;
  const model = payload.model === undefined ? DEFAULT_IMAGE_MODEL : payload.model;
  if (!isImageModelId(model)) {
    return Response.json(
      { error: { message: "Select a supported image model." } },
      { status: 400 },
    );
  }

  const complexity = supportsImageComplexity(model)
    ? payload.complexity === undefined ? DEFAULT_IMAGE_COMPLEXITY : payload.complexity
    : undefined;
  if (complexity !== undefined && !isImageComplexity(complexity)) {
    return Response.json(
      { error: { message: "Select a supported complexity: low, medium, or high." } },
      { status: 400 },
    );
  }

  if (!isImageDataUrl(payload.imageDataUrl)) {
    return Response.json(
      { error: { message: "imageDataUrl must be a valid base64 image data URL" } },
      { status: 400 }
    );
  }
  const imageDataUrl = payload.imageDataUrl;

  const styleIds = normalizePhotoboothStyleIds(payload.styleIds);
  if (!styleIds.length) {
    return Response.json(
      { error: { message: "At least one valid styleId is required" } },
      { status: 400 }
    );
  }

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    return Response.json(
      {
        error: { message: "OPENAI_API_KEY is not configured" },
      },
      { status: 500 }
    );
  }

  const connection = imageEditsConnection(apiKey);
  const encoder = new TextEncoder();
  const upstreamAbortController = new AbortController();
  const onAbort = () => upstreamAbortController.abort();
  request.signal.addEventListener("abort", onAbort);
  if (request.signal.aborted) onAbort();

  let writeQueue = Promise.resolve();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit: EmitFn = async (event, data) => {
        if (upstreamAbortController.signal.aborted) return;
        const chunk = formatSseChunk(event, data);
        writeQueue = writeQueue.then(() => {
          if (!upstreamAbortController.signal.aborted) {
            controller.enqueue(encoder.encode(chunk));
          }
        });
        await writeQueue;
      };

      try {
        await emit("session-start", {
          model,
          styles: styleIds
            .map((id) => findPhotoboothStyle(id))
            .filter(
              (
                style
              ): style is NonNullable<ReturnType<typeof findPhotoboothStyle>> =>
                Boolean(style)
            )
            .map((style) => ({
              id: style.id,
              label: style.label,
              description: style.description,
            })),
        });

        let remaining: Promise<void[]> | undefined;
        const run = async (styleId: PhotoboothStyleId, onEvent = emit) => {
          try {
            await runStyleEdit(
              styleId,
              model,
              complexity,
              imageDataUrl,
              connection,
              onEvent,
              upstreamAbortController.signal
            );
          } catch (error) {
            if (upstreamAbortController.signal.aborted || isAbortError(error)) {
              return;
            }
            if (!remaining && error instanceof AccessError) throw error;

            await emit("style-error", {
              styleId,
              message:
                error instanceof Error && error.message
                  ? error.message
                  : "Style generation failed.",
            });
          }
        };

        const [first, ...peers] = styleIds;
        const startPeers = () => {
          if (!remaining && peers.length && !upstreamAbortController.signal.aborted) {
            remaining = Promise.all(peers.map((id) => run(id)));
          }
        };
        // Check the first requested edit for an early access denial. If it
        // stalls, access is still unknown. Leave the other edits their full
        // 240-second timeout within this route's 300-second deadline.
        const timer = peers.length ? setTimeout(startPeers, 5_000) : undefined;
        try {
          await run(first, async (event, data) => {
            await emit(event, data);
            if (event === "style-partial" || event === "style-final") startPeers();
          });
        } finally {
          clearTimeout(timer);
        }
        // A style-specific error should not prevent the other styles from running.
        startPeers();
        await remaining;

        if (!upstreamAbortController.signal.aborted) {
          await emit("session-complete", {});
          await writeQueue;
          controller.close();
        }
      } catch (error) {
        if (!upstreamAbortController.signal.aborted) {
          try {
            await emit("session-error", {
              message:
                error instanceof Error && error.message
                  ? error.message
                  : "Unexpected streaming error.",
            });
            await writeQueue;
            controller.close();
          } catch {
            controller.error(error);
          }
        }
      } finally {
        request.signal.removeEventListener("abort", onAbort);
      }
    },
    cancel() {
      upstreamAbortController.abort();
      request.signal.removeEventListener("abort", onAbort);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

export async function GET() {
  return Response.json({
    styles: PHOTOBOOTH_STYLES.map(({ id, label, description }) => ({
      id,
      label,
      description,
    })),
  });
}
