import { IMAGEGEN_API_ROUTE } from "@/lib/constants";
import {
  DEFAULT_IMAGE_COMPLEXITY,
  type ImageComplexity,
  type ImageModelId,
  supportsImageComplexity,
} from "@/lib/image-models";
import type { PhotoboothStyleId } from "@/lib/photobooth-styles";
import { readSse } from "@/lib/sse";

export interface HttpError<T = unknown> extends Error {
  status: number;
  payload: T;
}

const parseJson = async <T = unknown>(response: Response): Promise<T> => {
  const text = await response.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return {} as T;
  }
};

const buildHttpError = <T>(response: Response, payload: T): HttpError<T> => {
  const detail = (payload as { error?: string | { message?: string } })?.error;
  const message =
    (typeof detail === "string" ? detail : detail?.message) ||
    response.statusText ||
    "Request failed";
  const error = new Error(message) as HttpError<T>;
  error.status = response.status;
  error.payload = payload;
  return error;
};

export type ImagegenStreamEventName =
  | "session-start"
  | "style-start"
  | "style-partial"
  | "style-final"
  | "style-error"
  | "session-error"
  | "session-complete";

export interface StreamImagegenRequest {
  model: ImageModelId;
  complexity?: ImageComplexity;
  imageDataUrl: string;
  styleIds: PhotoboothStyleId[];
  signal?: AbortSignal;
  onEvent: (
    eventName: ImagegenStreamEventName,
    payload: Record<string, unknown>,
  ) => void;
}

export const streamImagegenStyles = async ({
  model,
  complexity = DEFAULT_IMAGE_COMPLEXITY,
  imageDataUrl,
  styleIds,
  signal,
  onEvent,
}: StreamImagegenRequest): Promise<void> => {
  const response = await fetch(IMAGEGEN_API_ROUTE, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      imageDataUrl,
      styleIds,
      model,
      ...(supportsImageComplexity(model) ? { complexity } : {}),
    }),
    signal,
  });

  if (!response.ok) {
    const payload = await parseJson(response);
    throw buildHttpError(response, payload);
  }

  if (!response.body) {
    throw new Error("No stream body returned by server.");
  }

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("text/event-stream")) {
    const payload = await parseJson<{
      results?: Array<{
        styleId?: string;
        label?: string;
        imageUrl?: string | null;
        error?: string | null;
      }>;
    }>(response);

    for (const result of payload.results ?? []) {
      if (typeof result.imageUrl === "string" && result.imageUrl) {
        onEvent("style-final", {
          styleId: result.styleId,
          label: result.label,
          imageDataUrl: result.imageUrl,
        });
      } else {
        onEvent("style-error", {
          styleId: result.styleId,
          message: result.error ?? "Style generation failed.",
        });
      }
    }

    onEvent("session-complete", {});
    return;
  }

  for await (const { eventName, data } of readSse(response.body)) {
    if (data === "[DONE]") break;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(data);
    } catch {
      throw new Error("Invalid image generation event.");
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Invalid image generation event.");
    }
    if (
      eventName === "style-final" &&
      (typeof payload.imageDataUrl !== "string" || !payload.imageDataUrl)
    ) {
      throw new Error("Missing final image.");
    }
    if (eventName === "session-error") {
      throw new ImagegenSessionError(payload);
    }
    onEvent(eventName as ImagegenStreamEventName, payload);
    if (eventName === "session-complete") return;
  }
  throw new Error(
    "Connection closed before generation finished. Please try again.",
  );
};

export class ImagegenSessionError extends Error {
  readonly code?: string;
  constructor(payload: Record<string, unknown>) {
    super(
      typeof payload.message === "string"
        ? payload.message
        : "Image generation failed.",
    );
    if (typeof payload.code === "string") this.code = payload.code;
  }
}
