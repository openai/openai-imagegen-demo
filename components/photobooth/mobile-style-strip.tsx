import {
  ModelSelector,
  type ModelSelectorProps,
} from "@/components/photobooth/model-selector";
import { StyleOptionsList } from "@/components/photobooth/style-options-list";
import { Button } from "@/components/ui/button";
import type { PhotoboothStyleId } from "@/lib/photobooth-styles";

type MobileStyleStripProps = ModelSelectorProps & {
  canGenerate: boolean;
  onGenerate: () => void;
  onToggleStyle: (styleId: PhotoboothStyleId) => void;
  selectedStyleIds: PhotoboothStyleId[];
};

export const MobileStyleStrip = ({
  canGenerate,
  onGenerate,
  onToggleStyle,
  selectedStyleIds,
  selectedModel,
  onModelChange,
  selectedComplexity,
  onComplexityChange,
}: MobileStyleStripProps) => (
  <div className="mt-2 shrink-0 space-y-3 lg:hidden">
    <ModelSelector
      selectedModel={selectedModel}
      onModelChange={onModelChange}
      selectedComplexity={selectedComplexity}
      onComplexityChange={onComplexityChange}
    />
    <div className="-mx-1 overflow-x-auto pb-3">
      <StyleOptionsList
        compact
        direction="row"
        onToggleStyle={onToggleStyle}
        selectedStyleIds={selectedStyleIds}
      />
    </div>

    <Button
      className="h-11 w-full rounded-xl px-5 text-base"
      disabled={!canGenerate}
      onClick={onGenerate}
    >
      Generate Styles
    </Button>
  </div>
);
