import type { NextRequest } from "next/server";
import { validateApiRequest } from "@/lib/api-request";
import {
  OPENAI_IMAGE_OUTPUT_FORMAT,
  OPENAI_IMAGE_OUTPUT_REQUIREMENTS,
  OPENAI_IMAGE_PARTIAL_IMAGES,
  OPENAI_IMAGE_QUALITY,
  OPENAI_IMAGE_SIZE,
} from "@/lib/constants";
import { isImageDataUrl, MAX_IMAGE_URL_LENGTH } from "@/lib/image-data";
import {
  editError,
  ImageEditError,
  responseError,
} from "@/lib/image-edit-error";
import {
  DEFAULT_IMAGE_COMPLEXITY,
  DEFAULT_IMAGE_MODEL,
  type ImageComplexity,
  type ImageModelId,
  isImageComplexity,
  isImageModelId,
  supportsImageComplexity,
} from "@/lib/image-models";
import { normalizePhotoboothStyleIds } from "@/lib/photobooth-style-utils";
import {
  findPhotoboothStyle,
  PHOTOBOOTH_STYLES,
  type PhotoboothStyleId,
} from "@/lib/photobooth-styles";
import { formatSseChunk, readSse } from "@/lib/sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

type RequestPayload = {
  model?: unknown;
  complexity?: unknown;
  imageDataUrl?: unknown;
  styleIds?: unknown;
};

type EmitFn = (event: string, data: Record<string, unknown>) => void;

type StreamPayload = Record<string, unknown>;

type ValidationResult<T> =
  { ok: true; value: T } | { ok: false; message: string; status: number };

// Allow room for style IDs and request metadata alongside one image URL.
// Count bytes while reading as chunked requests need not declare their size.
const MAX_BODY_BYTES = MAX_IMAGE_URL_LENGTH + 64 * 1024;
const tooLarge = {
  ok: false,
  message: "Photo is too large. Choose an image under 15 MiB.",
  status: 413,
} as const;

async function readJsonPayload(
  request: NextRequest,
): Promise<ValidationResult<RequestPayload>> {
  const reader = request.body?.getReader();
  try {
    if (!reader)
      return { ok: false, message: "Missing request body", status: 400 };
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let text = "";
    let bytes = 0;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        return tooLarge;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    const value: unknown = JSON.parse(text + decoder.decode());
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return {
        ok: false,
        message: "Request body must be a JSON object",
        status: 400,
      };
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
  } finally {
    reader?.releaseLock();
  }
}

function toDataUrl(base64: string, outputFormat?: unknown) {
  const format =
    typeof outputFormat === "string" && outputFormat.trim()
      ? outputFormat.trim().toLowerCase()
      : "png";
  const normalized = format === "jpg" ? "jpeg" : format;
  const url = `data:image/${normalized};base64,${base64}`;
  return isImageDataUrl(url) ? url : null;
}

async function relayOpenAiStream(
  stream: ReadableStream<Uint8Array>,
  styleId: PhotoboothStyleId,
  emit: EmitFn,
) {
  for await (const { eventName, data } of readSse(stream)) {
    if (data === "[DONE]") break;
    let payload: StreamPayload;
    try {
      payload = JSON.parse(data) ?? {};
    } catch {
      if (eventName === "error") throw new ImageEditError("failed");
      continue;
    }
    if (eventName === "error" || payload.type === "error" || payload.error) {
      throw editError(payload);
    }
    const eventType = payload.type ?? eventName;
    const b64 = payload.b64_json;
    if (typeof b64 !== "string" || !b64) continue;
    if (eventType === "image_edit.partial_image") {
      const imageDataUrl = toDataUrl(b64, payload.output_format);
      if (!imageDataUrl) continue;
      emit("style-partial", {
        styleId,
        imageDataUrl,
        partialIndex:
          typeof payload.partial_image_index === "number"
            ? payload.partial_image_index
            : null,
      });
    } else if (eventType === "image_edit.completed") {
      const imageDataUrl = toDataUrl(b64, payload.output_format);
      if (!imageDataUrl) throw new ImageEditError("failed");
      emit("style-final", { styleId, imageDataUrl });
      return;
    }
  }
  throw new ImageEditError("incomplete");
}

function createEditRequest(
  model: ImageModelId,
  complexity: ImageComplexity | undefined,
  imageDataUrl: string,
  apiKey: string,
  signal: AbortSignal,
) {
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

  return (prompt: string) =>
    fetch(endpoint, {
      method: "POST",
      redirect: "error",
      headers,
      signal: AbortSignal.any([signal, AbortSignal.timeout(240_000)]),
      body: JSON.stringify({
        model,
        ...(complexity !== undefined ? { complexity } : {}),
        prompt: `${prompt}\n\n${OPENAI_IMAGE_OUTPUT_REQUIREMENTS}`,
        images: [{ image_url: imageDataUrl }],
        size: OPENAI_IMAGE_SIZE,
        quality: OPENAI_IMAGE_QUALITY,
        output_format: OPENAI_IMAGE_OUTPUT_FORMAT,
        // Each portrait is a standalone edit. Sunburst can save eligible
        // JSON edits by default for continuation via previous_request_id.
        store: false,
        stream: true,
        partial_images: OPENAI_IMAGE_PARTIAL_IMAGES,
      }),
    });
}

async function relayEdit(
  response: Response,
  styleId: PhotoboothStyleId,
  emit: EmitFn,
) {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("text/event-stream") && response.body) {
    return relayOpenAiStream(response.body, styleId, emit);
  }

  const payload = (await response.json()) as {
    type?: unknown;
    error?: unknown;
    output_format?: unknown;
    data?: Array<{ b64_json?: string; output_format?: string }>;
  };
  if (payload.error || payload.type === "error") throw editError(payload);
  const first = payload.data?.[0];
  if (typeof first?.b64_json !== "string" || !first.b64_json) {
    throw new ImageEditError("failed");
  }
  const imageDataUrl = toDataUrl(
    first.b64_json,
    first.output_format ?? payload.output_format,
  );
  if (!imageDataUrl) throw new ImageEditError("failed");
  emit("style-final", { styleId, imageDataUrl });
}

// Use the first requested edit to detect shared access failures. A slow first
// image must leave the other edits enough time within the 300s route budget.
async function runEdits(
  [first, ...rest]: PhotoboothStyleId[],
  signal: AbortSignal,
  emit: EmitFn,
  requestEdit: (prompt: string) => Promise<Response>,
) {
  const ready = Promise.withResolvers<void>();
  const release = () => ready.resolve();
  const timer = rest.length ? setTimeout(release, 5_000) : undefined;
  let waiting = true;
  const run = async (id: PhotoboothStyleId) => {
    try {
      const style = findPhotoboothStyle(id);
      if (!style || signal.aborted) return;
      emit("style-start", { styleId: id, label: style.label });
      const response = await requestEdit(style.prompt);
      if (!response.ok) {
        // The status can arrive just before the deadline. Let the bounded
        // error reader distinguish a shared denial from a style failure.
        clearTimeout(timer);
        throw await responseError(response);
      }
      await relayEdit(response, id, (event, data) => {
        emit(event, data);
        if (event === "style-partial" || event === "style-final")
          ready.resolve();
      });
    } catch (cause) {
      if (signal.aborted) return;
      const error =
        cause instanceof ImageEditError ? cause : new ImageEditError("failed");
      if (waiting && error.blocksSession) throw error;
      emit("style-error", {
        styleId: id,
        code: error.code,
        message: error.message,
      });
    }
  };

  const firstEdit = run(first);
  signal.addEventListener("abort", release, { once: true });
  try {
    await Promise.race([firstEdit, ready.promise]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", release);
  }
  if (signal.aborted) return;
  waiting = false;
  await Promise.all([firstEdit, ...rest.map(run)]);
}

export async function POST(request: NextRequest) {
  const rejection = validateApiRequest(request);
  if (rejection) return rejection;

  const bodyResult = await readJsonPayload(request);
  if (!bodyResult.ok) {
    return Response.json(
      { error: { message: bodyResult.message } },
      { status: bodyResult.status },
    );
  }
  const payload = bodyResult.value;
  const model =
    payload.model === undefined ? DEFAULT_IMAGE_MODEL : payload.model;
  if (!isImageModelId(model)) {
    return Response.json(
      { error: { message: "Select a supported image model." } },
      { status: 400 },
    );
  }

  const complexity = supportsImageComplexity(model)
    ? payload.complexity === undefined
      ? DEFAULT_IMAGE_COMPLEXITY
      : payload.complexity
    : undefined;
  if (complexity !== undefined && !isImageComplexity(complexity)) {
    return Response.json(
      {
        error: {
          message: "Select a supported complexity: low, medium, or high.",
        },
      },
      { status: 400 },
    );
  }

  if (
    typeof payload.imageDataUrl === "string" &&
    payload.imageDataUrl.length > MAX_IMAGE_URL_LENGTH
  ) {
    return Response.json(
      { error: { message: tooLarge.message } },
      { status: tooLarge.status },
    );
  }
  if (!isImageDataUrl(payload.imageDataUrl)) {
    return Response.json(
      {
        error: {
          message: "imageDataUrl must be a base64 PNG, JPEG or WebP image",
        },
      },
      { status: 400 },
    );
  }
  const imageDataUrl = payload.imageDataUrl;

  const styleIds = normalizePhotoboothStyleIds(payload.styleIds);
  if (!styleIds.length) {
    return Response.json(
      { error: { message: "At least one valid styleId is required" } },
      { status: 400 },
    );
  }

  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    return Response.json(
      {
        error: { message: "OPENAI_API_KEY is not configured" },
      },
      { status: 500 },
    );
  }

  const encoder = new TextEncoder();
  const upstreamAbortController = new AbortController();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      if (request.signal.aborted) {
        controller.close();
        return;
      }
      const onAbort = () => {
        upstreamAbortController.abort();
        controller.close();
      };
      request.signal.addEventListener("abort", onAbort, {
        signal: upstreamAbortController.signal,
      });

      const { signal } = upstreamAbortController;
      const emit: EmitFn = (event, data) => {
        if (!signal.aborted) {
          controller.enqueue(encoder.encode(formatSseChunk(event, data)));
        }
      };

      try {
        emit("session-start", {
          model,
          styles: styleIds
            .map((id) => findPhotoboothStyle(id))
            .filter(
              (
                style,
              ): style is NonNullable<ReturnType<typeof findPhotoboothStyle>> =>
                Boolean(style),
            )
            .map((style) => ({
              id: style.id,
              label: style.label,
              description: style.description,
            })),
        });

        const requestEdit = createEditRequest(
          model,
          complexity,
          imageDataUrl,
          apiKey,
          signal,
        );
        await runEdits(styleIds, signal, emit, requestEdit);
        emit("session-complete", {});
      } catch (cause) {
        const error =
          cause instanceof ImageEditError
            ? cause
            : new ImageEditError("failed");
        emit("session-error", { code: error.code, message: error.message });
      } finally {
        request.signal.removeEventListener("abort", onAbort);
        if (!signal.aborted) controller.close();
      }
    },
    cancel() {
      upstreamAbortController.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

export async function GET(request: NextRequest) {
  const rejection = validateApiRequest(request);
  if (rejection) return rejection;

  return Response.json({
    styles: PHOTOBOOTH_STYLES.map(({ id, label, description }) => ({
      id,
      label,
      description,
    })),
  });
}
