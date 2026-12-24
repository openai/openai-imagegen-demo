"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import { CaptureStage } from "@/components/photobooth/capture-stage";
import { DesktopStylePanel } from "@/components/photobooth/desktop-style-panel";
import { MobileStyleStrip } from "@/components/photobooth/mobile-style-strip";
import { usePendingRequest } from "@/components/photobooth/pending-request";
import { usePhotoboothCapture } from "@/hooks/use-photobooth-capture";
import {
  DEFAULT_SELECTED_STYLE_IDS,
  MAX_SELECTED_STYLES,
} from "@/lib/constants";
import { IMAGE_TYPES } from "@/lib/image-data";
import {
  DEFAULT_IMAGE_COMPLEXITY,
  DEFAULT_IMAGE_MODEL,
  type ImageComplexity,
  type ImageModelId,
  isImageModelId,
  supportsImageComplexity,
} from "@/lib/image-models";
import type { PhotoboothStyleId } from "@/lib/photobooth-styles";

const MODEL_STORAGE_KEY = "photobooth-model";

export default function HomePage() {
  const router = useRouter();
  const pendingRequest = usePendingRequest();
  const [navigating, startTransition] = useTransition();
  const [selectedModel, setSelectedModel] =
    useState<ImageModelId>(DEFAULT_IMAGE_MODEL);
  const [selectedComplexity, setSelectedComplexity] = useState<ImageComplexity>(
    DEFAULT_IMAGE_COMPLEXITY,
  );
  const [selectedStyles, setSelectedStyles] = useState<PhotoboothStyleId[]>([
    ...DEFAULT_SELECTED_STYLE_IDS,
  ]);
  const {
    canvasRef,
    captureError,
    cameraStream,
    fileInputRef,
    isDragActive,
    onDragLeave,
    onDragOver,
    onDrop,
    onFileChange,
    openUploadPicker,
    resetCapture,
    selectedImage,
    setCaptureError,
    startCamera,
    takePhoto,
    videoRef,
  } = usePhotoboothCapture();

  useEffect(() => {
    try {
      const savedModel = localStorage.getItem(MODEL_STORAGE_KEY);
      if (isImageModelId(savedModel)) setSelectedModel(savedModel);
    } catch {
      // Keep the default when browser storage is unavailable.
    }
  }, []);

  const onModelChange = useCallback((model: ImageModelId) => {
    setSelectedModel(model);
    try {
      localStorage.setItem(MODEL_STORAGE_KEY, model);
    } catch {
      // Model selection still works without persistence.
    }
  }, []);

  const onReset = useCallback(() => {
    resetCapture();
    setSelectedStyles([...DEFAULT_SELECTED_STYLE_IDS]);
  }, [resetCapture]);

  const toggleStyle = useCallback((styleId: PhotoboothStyleId) => {
    setSelectedStyles((previousStyles) =>
      previousStyles.includes(styleId)
        ? previousStyles.filter((id) => id !== styleId)
        : previousStyles.length >= MAX_SELECTED_STYLES
          ? previousStyles
          : [...previousStyles, styleId],
    );
  }, []);

  const canContinue =
    Boolean(selectedImage) && selectedStyles.length > 0 && !navigating;

  // If navigation was interrupted and this page stayed mounted, discard
  // the unconsumed request so a new selection can be submitted.
  useEffect(() => {
    if (!navigating) pendingRequest.current = null;
  }, [navigating, pendingRequest]);

  const onGenerate = () => {
    if (!selectedImage || !canContinue || pendingRequest.current) return;

    pendingRequest.current = {
      model: selectedModel,
      ...(supportsImageComplexity(selectedModel)
        ? { complexity: selectedComplexity }
        : {}),
      imageDataUrl: selectedImage.dataUrl,
      styleIds: selectedStyles,
    };
    setCaptureError("");
    startTransition(() => router.push("/results"));
  };

  return (
    <main
      inert={navigating}
      aria-busy={navigating}
      className="min-h-dvh bg-background lg:h-dvh lg:overflow-hidden"
    >
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_top_left,rgba(56,189,248,0.17),transparent_40%),radial-gradient(circle_at_bottom_right,rgba(148,163,184,0.16),transparent_50%)]" />

      <div className="relative flex min-h-dvh w-full flex-col gap-3 p-3 md:p-4 lg:h-full lg:flex-row">
        <CaptureStage
          cameraStream={cameraStream}
          isDragActive={isDragActive}
          onDragLeave={onDragLeave}
          onDragOver={onDragOver}
          onDrop={onDrop}
          onReset={onReset}
          onStartCamera={startCamera}
          onTakePhoto={takePhoto}
          onUploadPhoto={openUploadPicker}
          selectedImageDataUrl={selectedImage?.dataUrl ?? null}
          selectedImageSource={selectedImage?.source ?? null}
          videoRef={videoRef}
        />

        <MobileStyleStrip
          selectedModel={selectedModel}
          onModelChange={onModelChange}
          selectedComplexity={selectedComplexity}
          onComplexityChange={setSelectedComplexity}
          canGenerate={canContinue}
          onGenerate={onGenerate}
          onToggleStyle={toggleStyle}
          selectedStyleIds={selectedStyles}
        />

        <DesktopStylePanel
          selectedModel={selectedModel}
          onModelChange={onModelChange}
          selectedComplexity={selectedComplexity}
          onComplexityChange={setSelectedComplexity}
          canGenerate={canContinue}
          onGenerate={onGenerate}
          onToggleStyle={toggleStyle}
          selectedStyleIds={selectedStyles}
        />

        <input
          ref={fileInputRef}
          type="file"
          accept={IMAGE_TYPES.join(",")}
          className="hidden"
          onChange={onFileChange}
        />

        {captureError ? (
          <p
            role="alert"
            className="absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-full bg-destructive/10 px-4 py-1.5 text-sm text-destructive"
          >
            {captureError}
          </p>
        ) : null}
      </div>

      <canvas ref={canvasRef} className="hidden" />
    </main>
  );
}
