import { IMAGEGEN_API_ROUTE } from "@/lib/constants";
import { isImageDataUrl } from "@/lib/image-data";
import {
  DEFAULT_IMAGE_COMPLEXITY,
  type ImageComplexity,
  type ImageModelId,
  supportsImageComplexity,
} from "@/lib/image-models";
import type { PhotoboothStyleId } from "@/lib/photobooth-styles";
import { readSse } from "@/lib/sse";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && !!value && !Array.isArray(value);
}

const eventNames = [
  "session-start",
  "style-start",
  "style-partial",
  "style-final",
  "style-error",
  "session-error",
  "session-complete",
] as const;

export type ImagegenStreamEventName = (typeof eventNames)[number];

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
    redirect: "error",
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
    const payload: unknown = await response.json().catch(() => null);
    const error = isRecord(payload) ? payload.error : null;
    const message = isRecord(error) ? error.message : error;
    throw new Error(
      typeof message === "string" && message
        ? message
        : response.statusText || "Request failed",
    );
  }

  if (!response.body) throw new Error("No stream body returned by server.");

  // Both streaming and JSON responses must contain local raster data. Never
  // pass a remote URL or an executable link to a preview or download button.
  const pending = new Set<string>(styleIds);
  const deliver = (
    name: ImagegenStreamEventName,
    payload: Record<string, unknown>,
  ) => {
    if (name.startsWith("style-")) {
      const { styleId, imageDataUrl } = payload;
      if (typeof styleId !== "string" || !pending.has(styleId)) return;
      if (name === "style-final" || name === "style-error")
        pending.delete(styleId);
      if (
        (name === "style-partial" || name === "style-final") &&
        !isImageDataUrl(imageDataUrl)
      ) {
        if (name === "style-final")
          onEvent("style-error", {
            styleId,
            message: "Missing or invalid final image.",
          });
        return;
      }
    }
    onEvent(name, payload);
  };

  const contentType = response.headers
    .get("content-type")
    ?.split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (contentType !== "text/event-stream") {
    const payload: unknown = await response.json().catch(() => null);
    if (!isRecord(payload) || !Array.isArray(payload.results)) {
      throw new Error("Invalid image generation response.");
    }
    for (const result of payload.results) {
      if (!isRecord(result)) continue;
      const { styleId, label, imageUrl, error } = result;
      if (imageUrl) {
        deliver("style-final", { styleId, label, imageDataUrl: imageUrl });
      } else {
        deliver("style-error", {
          styleId,
          message:
            typeof error === "string" ? error : "Style generation failed.",
        });
      }
    }
    onEvent("session-complete", {});
    return;
  }

  for await (const { eventName, data } of readSse(response.body)) {
    if (data === "[DONE]") break;
    const name = eventNames.find((value) => value === eventName);
    if (!name) continue;
    let payload: unknown;
    try {
      payload = JSON.parse(data);
    } catch {
      throw new Error("Invalid image generation event.");
    }
    if (!isRecord(payload)) throw new Error("Invalid image generation event.");
    if (name === "session-error") throw new ImagegenSessionError(payload);
    deliver(name, payload);
    if (name === "session-complete") return;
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
