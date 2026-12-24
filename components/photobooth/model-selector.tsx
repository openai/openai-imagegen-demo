import { useId } from "react";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  IMAGE_COMPLEXITIES,
  IMAGE_MODELS,
  type ImageComplexity,
  type ImageModelId,
  isImageComplexity,
  isImageModelId,
  supportsImageComplexity,
} from "@/lib/image-models";
import { ModelGuidance } from "./model-guidance";

export type ModelSelectorProps = {
  selectedModel: ImageModelId;
  onModelChange: (model: ImageModelId) => void;
  selectedComplexity: ImageComplexity;
  onComplexityChange: (complexity: ImageComplexity) => void;
};

export function ModelSelector({
  selectedModel,
  onModelChange,
  selectedComplexity,
  onComplexityChange,
}: ModelSelectorProps) {
  const id = useId();
  const complexityId = useId();

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          Image model
        </label>
        <Select
          value={selectedModel}
          onValueChange={(value) => {
            if (isImageModelId(value)) onModelChange(value);
          }}
        >
          <SelectTrigger
            id={id}
            className="h-11 gap-2 rounded-xl bg-background px-3 shadow-none"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-xl">
            {[true, false].map((recommended) => (
              <SelectGroup key={String(recommended)}>
                <SelectLabel className="px-3 py-1 text-xs font-medium text-muted-foreground">
                  {recommended ? "Recommended" : "Earlier models"}
                </SelectLabel>
                {IMAGE_MODELS.filter(
                  (option) => option.recommended === recommended,
                ).map((option) => (
                  <SelectItem
                    key={option.id}
                    value={option.id}
                    className="rounded-lg py-2 pl-3"
                  >
                    {option.id}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        <ModelGuidance model={selectedModel} />
      </div>
      {supportsImageComplexity(selectedModel) ? (
        <div className="flex flex-col gap-2">
          <label htmlFor={complexityId} className="text-sm font-medium">
            Complexity
          </label>
          <Select
            value={selectedComplexity}
            onValueChange={(value) => {
              if (isImageComplexity(value)) onComplexityChange(value);
            }}
          >
            <SelectTrigger
              id={complexityId}
              className="h-11 gap-2 rounded-xl bg-background px-3 shadow-none"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="rounded-xl">
              {IMAGE_COMPLEXITIES.map((complexity) => (
                <SelectItem
                  key={complexity}
                  value={complexity}
                  className="rounded-lg py-2 pl-3"
                >
                  {complexity[0].toUpperCase() + complexity.slice(1)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
    </div>
  );
}
