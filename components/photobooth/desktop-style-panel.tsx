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
  <aside className="hidden h-full w-1/5 min-w-[260px] max-w-[340px] overflow-y-auto rounded-3xl border bg-card/90 lg:block">
    <div className="flex h-full min-h-[26rem] flex-col">
      <div className="border-b p-3">
        <ModelSelector
          selectedModel={selectedModel}
          onModelChange={onModelChange}
          selectedComplexity={selectedComplexity}
          onComplexityChange={onComplexityChange}
        />
      </div>
      <div className="flex-1 overflow-y-auto p-3">
        <StyleOptionsList
          onToggleStyle={onToggleStyle}
          selectedStyleIds={selectedStyleIds}
        />
      </div>

      <div className="p-3">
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
