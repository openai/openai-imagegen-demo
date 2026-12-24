// The Images edits API limits each JSON image_url to 20,971,520 characters.
export const MAX_IMAGE_URL_LENGTH = 20 * 1024 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

export function fitsImageUrl(file: Pick<File, "size" | "type">) {
  return (
    `data:${file.type};base64,`.length + 4 * Math.ceil(file.size / 3) <=
    MAX_IMAGE_URL_LENGTH
  );
}

// Check the declared type, base64 envelope and file signature without
// decoding a whole portrait or trusting a browser-supplied MIME type.
export function imageFormat(value: unknown) {
  if (typeof value !== "string") return null;
  const prefix = /^data:image\/(png|jpeg|webp);base64,/.exec(value);
  if (!prefix) return null;
  const data = value.slice(prefix[0].length);
  if (
    data.length < 16 ||
    data.length % 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
  )
    return null;
  const header = atob(data.slice(0, 16));
  switch (prefix[1]) {
    case "png":
      return header.startsWith("\x89PNG\r\n\x1a\n") ? "png" : null;
    case "jpeg":
      return header.startsWith("\xff\xd8\xff") ? "jpeg" : null;
    case "webp":
      return header.startsWith("RIFF") && header.slice(8) === "WEBP"
        ? "webp"
        : null;
    default:
      return null;
  }
}

export function isImageDataUrl(value: unknown): value is string {
  return imageFormat(value) !== null;
}
