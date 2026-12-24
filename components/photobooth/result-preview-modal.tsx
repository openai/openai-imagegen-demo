import { Download, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { ResultPreviewState } from "@/types/photobooth";

type ResultPreviewModalProps = {
  canDownload: boolean;
  modalState: ResultPreviewState;
  onClose: () => void;
  onDownload: () => void;
};

export const ResultPreviewModal = ({
  canDownload,
  modalState,
  onClose,
  onDownload,
}: ResultPreviewModalProps) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (modalState) dialogRef.current?.showModal();
  }, [modalState]);

  if (!modalState) return null;

  return (
    <dialog
      ref={dialogRef}
      className="m-auto max-w-none overflow-visible bg-transparent backdrop:bg-black/90"
      closedby="any"
      aria-label={`${modalState.label} preview`}
      onClose={onClose}
    >
      <div className="fixed inset-x-4 top-4 z-10 flex items-center justify-between md:inset-x-8">
        <p className="rounded-full border border-white/20 bg-black/35 px-3 py-1.5 text-sm font-medium text-white backdrop-blur-md md:text-base">
          {modalState.label}
        </p>
        <div className="flex items-center gap-1.5 rounded-full border border-white/20 bg-black/35 p-1.5 backdrop-blur-md">
          {canDownload ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-9 rounded-full px-3 text-white hover:bg-white/15 hover:text-white"
              onClick={onDownload}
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
        src={modalState.imageUrl}
        alt={`${modalState.label} full preview`}
        className="max-h-[calc(100svh-8rem)] max-w-[calc(100vw-2rem)] rounded-xl object-contain shadow-2xl md:max-h-[calc(100svh-10rem)] md:max-w-[calc(100vw-5rem)]"
      />
    </dialog>
  );
};
