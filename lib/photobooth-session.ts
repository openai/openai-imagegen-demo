import { PHOTOBOOTH_SESSION_STORAGE_KEY } from "@/lib/constants";
import {
  DEFAULT_IMAGE_COMPLEXITY,
  DEFAULT_IMAGE_MODEL,
  isImageComplexity,
  isImageModelId,
  supportsImageComplexity,
} from "@/lib/image-models";
import { normalizePhotoboothStyleIds } from "@/lib/photobooth-style-utils";
import type { PhotoboothRequestPayload } from "@/types/photobooth";

const hasSessionStorage = () => typeof window !== "undefined";

export const savePhotoboothRequest = (request: PhotoboothRequestPayload) => {
  if (!hasSessionStorage()) return false;

  try {
    sessionStorage.setItem(
      PHOTOBOOTH_SESSION_STORAGE_KEY,
      JSON.stringify(request),
    );
    return true;
  } catch {
    return false;
  }
};

export const loadPhotoboothRequest = (): PhotoboothRequestPayload | null => {
  if (!hasSessionStorage()) return null;

  try {
    const raw = sessionStorage.getItem(PHOTOBOOTH_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      model?: unknown;
      complexity?: unknown;
      imageDataUrl?: unknown;
      styleIds?: unknown;
    };

    if (
      !parsed ||
      typeof parsed.imageDataUrl !== "string" ||
      !parsed.imageDataUrl.startsWith("data:image/") ||
      !parsed.imageDataUrl.includes(";base64,")
    ) {
      return null;
    }

    const styleIds = normalizePhotoboothStyleIds(parsed.styleIds);
    if (!styleIds.length) return null;
    const model =
      parsed.model === undefined ? DEFAULT_IMAGE_MODEL : parsed.model;
    if (!isImageModelId(model)) return null;
    const complexity = supportsImageComplexity(model)
      ? parsed.complexity === undefined
        ? DEFAULT_IMAGE_COMPLEXITY
        : parsed.complexity
      : undefined;
    if (complexity !== undefined && !isImageComplexity(complexity)) return null;

    return {
      model,
      ...(complexity !== undefined ? { complexity } : {}),
      imageDataUrl: parsed.imageDataUrl,
      styleIds,
    };
  } catch {
    return null;
  }
};

export const clearPhotoboothRequest = () => {
  if (!hasSessionStorage()) return;
  try {
    sessionStorage.removeItem(PHOTOBOOTH_SESSION_STORAGE_KEY);
  } catch {
    // Storage can be unavailable; users should still be able to return home.
  }
};
