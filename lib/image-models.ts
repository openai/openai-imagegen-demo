export const IMAGE_MODELS = [
  {
    id: "gpt-image-2.6-sunburst",
    label: "gpt-image-2.6-sunburst",
  },
  {
    id: "gpt-image-2.6-flare",
    label: "gpt-image-2.6-flare",
  },
  {
    id: "gpt-image-2.5-sunburst",
    label: "gpt-image-2.5-sunburst",
  },
  {
    id: "gpt-image-2.5-flare",
    label: "gpt-image-2.5-flare",
  },
  {
    id: "gpt-image-2",
    label: "gpt-image-2",
  },
] as const;

export type ImageModelId = (typeof IMAGE_MODELS)[number]["id"];

export const DEFAULT_IMAGE_MODEL: ImageModelId = "gpt-image-2.5-flare";

export const imageModelRetirement = (model: ImageModelId) =>
  model === "gpt-image-2"
    ? {
        notice: "Shutdown is scheduled for February 10, 2027. Consider gpt-image-2.6-sunburst or gpt-image-2.6-flare.",
        url: "https://developers.openai.com/api/docs/deprecations#2026-11-10-gpt-image-2",
      }
    : undefined;

export function imageModelAccessError(model: ImageModelId) {
  const retirement = imageModelRetirement(model);
  const summary = `Can't use ${model}. Check this project's model access.`;
  const url = retirement?.url ?? "https://developers.openai.com/api/docs/guides/rate-limits#model-availability";
  return {
    summary,
    retirement,
    url,
    message: [summary, retirement?.notice, url].filter(Boolean).join(" "),
  };
}

export const isImageModelId = (value: unknown): value is ImageModelId =>
  IMAGE_MODELS.some((model) => model.id === value);

export const IMAGE_COMPLEXITIES = ["low", "medium", "high"] as const;

export type ImageComplexity = (typeof IMAGE_COMPLEXITIES)[number];

export const DEFAULT_IMAGE_COMPLEXITY: ImageComplexity = "high";

export const isImageComplexity = (value: unknown): value is ImageComplexity =>
  IMAGE_COMPLEXITIES.some((complexity) => complexity === value);

export const supportsImageComplexity = (model: ImageModelId): boolean =>
  model === "gpt-image-2.6-sunburst" || model === "gpt-image-2.6-flare";
