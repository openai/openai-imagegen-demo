import { imageFormat } from "@/lib/image-data";
export const readFileAsDataUrl = (
  reader: FileReader,
  file: File,
): Promise<string> =>
  new Promise((resolve, reject) => {
    reader.onabort = () =>
      reject(new DOMException("Read cancelled", "AbortError"));

    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
        return;
      }
      reject(new Error("Unable to read image file."));
    };

    reader.onerror = () =>
      reject(reader.error || new Error("File read failed."));
    reader.readAsDataURL(file);
  });

export const downloadImage = (url: string, basename: string) => {
  const format = imageFormat(url);
  if (!format) return;
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${basename}.${format}`;
  anchor.rel = "noopener noreferrer";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
};
