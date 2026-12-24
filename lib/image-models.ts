export const IMAGE_MODELS = [
  { id: "gpt-image-2.6-sunburst", recommended: true, complexity: true },
  { id: "gpt-image-2.6-flare", recommended: true, complexity: true },
  { id: "gpt-image-2.5-sunburst", recommended: false, complexity: false },
  { id: "gpt-image-2.5-flare", recommended: false, complexity: false },
  { id: "gpt-image-2", recommended: false, complexity: false },
] as const;

export type ImageModelId = (typeof IMAGE_MODELS)[number]["id"];

export const DEFAULT_IMAGE_MODEL: ImageModelId = "gpt-image-2.6-sunburst";

export const isImageModelId = (value: unknown): value is ImageModelId =>
  IMAGE_MODELS.some((model) => model.id === value);

export const IMAGE_COMPLEXITIES = ["low", "medium", "high"] as const;

export type ImageComplexity = (typeof IMAGE_COMPLEXITIES)[number];

export const DEFAULT_IMAGE_COMPLEXITY: ImageComplexity = "high";

export const isImageComplexity = (value: unknown): value is ImageComplexity =>
  IMAGE_COMPLEXITIES.some((complexity) => complexity === value);

export const supportsImageComplexity = (model: ImageModelId): boolean =>
  IMAGE_MODELS.some((option) => option.id === model && option.complexity);
