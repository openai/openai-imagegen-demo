import {
  ModelSelector,
  type ModelSelectorProps,
} from "@/components/photobooth/model-selector";
import { StyleOptionsList } from "@/components/photobooth/style-options-list";
import { Button } from "@/components/ui/button";
import type { PhotoboothStyleId } from "@/lib/photobooth-styles";

type DesktopStylePanelProps = ModelSelectorProps & {
  canGenerate: boolean;
  onGenerate: () => void;
  onToggleStyle: (styleId: PhotoboothStyleId) => void;
  selectedStyleIds: PhotoboothStyleId[];
};

export const DesktopStylePanel = ({
  canGenerate,
  onGenerate,
  onToggleStyle,
  selectedStyleIds,
  selectedModel,
  onModelChange,
  selectedComplexity,
  onComplexityChange,
}: DesktopStylePanelProps) => (
  <aside className="hidden h-full w-1/5 min-w-[260px] max-w-[340px] overflow-hidden rounded-3xl border bg-card/90 lg:block">
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="border-b p-3">
          <ModelSelector
            selectedModel={selectedModel}
            onModelChange={onModelChange}
            selectedComplexity={selectedComplexity}
            onComplexityChange={onComplexityChange}
          />
        </div>
        <div className="p-3">
          <StyleOptionsList
            onToggleStyle={onToggleStyle}
            selectedStyleIds={selectedStyleIds}
          />
        </div>
      </div>
      <div className="shrink-0 p-3">
        <Button
          className="h-11 w-full rounded-xl px-5 text-base"
          disabled={!canGenerate}
          onClick={onGenerate}
        >
          Generate Styles
        </Button>
      </div>
    </div>
  </aside>
);
