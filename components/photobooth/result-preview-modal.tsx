import { Download, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { ResultCard } from "@/types/photobooth";

type ResultPreviewModalProps = {
  card: ResultCard;
  onClose: () => void;
  onDownload: (card: ResultCard) => void;
};

export const ResultPreviewModal = ({
  card,
  onClose,
  onDownload,
}: ResultPreviewModalProps) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const imageUrl = card.finalImageUrl ?? card.partialImageUrl;
  const hasImage = Boolean(imageUrl);
  useEffect(() => {
    // Closing the native dialog before unmount restores focus to the opener.
    if (hasImage) dialogRef.current?.showModal();
    else dialogRef.current?.close();
  }, [hasImage]);

  return (
    <dialog
      ref={dialogRef}
      className="m-auto max-w-none overflow-visible bg-transparent backdrop:bg-black/90"
      closedby="any"
      aria-label={`${card.label} preview`}
      onClose={onClose}
    >
      <div className="fixed inset-x-4 top-4 z-10 flex items-center justify-between md:inset-x-8">
        <p className="rounded-full border border-white/20 bg-black/35 px-3 py-1.5 text-sm font-medium text-white backdrop-blur-md md:text-base">
          {card.label}
        </p>
        <div className="flex items-center gap-1.5 rounded-full border border-white/20 bg-black/35 p-1.5 backdrop-blur-md">
          {card.status === "done" && card.finalImageUrl ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-9 rounded-full px-3 text-white hover:bg-white/15 hover:text-white"
              onClick={() => onDownload(card)}
            >
              <Download data-icon="inline-start" />
              Download
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            className="size-9 rounded-full text-white hover:bg-white/15 hover:text-white"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close preview"
          >
            <X />
          </Button>
        </div>
      </div>

      {/* biome-ignore lint/performance/noImgElement: Streamed results are data URLs. */}
      <img
        src={imageUrl ?? undefined}
        alt={`${card.label} full preview`}
        className="max-h-[calc(100svh-8rem)] max-w-[calc(100vw-2rem)] rounded-xl object-contain shadow-2xl md:max-h-[calc(100svh-10rem)] md:max-w-[calc(100vw-5rem)]"
      />
    </dialog>
  );
};
