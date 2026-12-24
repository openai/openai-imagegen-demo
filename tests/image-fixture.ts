// A one-pixel PNG. Exercise the same image validation as real portraits.
export const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
export const imageDataUrl = `data:image/png;base64,${png}`;
export const largeImage = () =>
  `data:image/png;base64,${png.slice(0, -4)}${"a".repeat(17 * 1024 * 1024)}`;
