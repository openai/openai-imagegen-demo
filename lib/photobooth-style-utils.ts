import { MAX_SELECTED_STYLES } from "@/lib/constants";
import {
  findPhotoboothStyle,
  type PhotoboothStyleId,
} from "@/lib/photobooth-styles";

export const normalizePhotoboothStyleIds = (
  rawStyleIds: unknown,
  maxStyles = MAX_SELECTED_STYLES,
): PhotoboothStyleId[] => {
  if (!Array.isArray(rawStyleIds) || maxStyles <= 0) {
    return [];
  }

  const ids = new Set<PhotoboothStyleId>();
  for (const value of rawStyleIds) {
    if (typeof value !== "string") continue;
    const style = findPhotoboothStyle(value.trim());
    if (style) ids.add(style.id);
    if (ids.size >= maxStyles) break;
  }
  return [...ids];
};
