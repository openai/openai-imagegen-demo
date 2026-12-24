import type { ImageModelId } from "@/lib/image-models";

export function ModelGuidance({
  model,
  unavailable = false,
}: {
  model: ImageModelId;
  unavailable?: boolean;
}) {
  if (model === "gpt-image-2") {
    return (
      <p role="status" className="text-sm">
        GPT Image 2 retires on February 10, 2027. Switch to
        gpt-image-2.6-sunburst or gpt-image-2.6-flare.{" "}
        <a
          className="underline"
          href="https://developers.openai.com/api/docs/deprecations#2026-11-10-gpt-image-2"
          target="_blank"
          rel="noreferrer"
        >
          Migration guide
        </a>
      </p>
    );
  }
  if (!unavailable) return null;
  return (
    <a
      className="text-sm underline"
      href="https://developers.openai.com/api/docs/guides/rate-limits#model-availability"
      target="_blank"
      rel="noreferrer"
    >
      Model availability
    </a>
  );
}
