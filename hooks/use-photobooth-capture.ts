import type { ChangeEvent, DragEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { readFileAsDataUrl } from "@/lib/browser/file-utils";
import {
  fitsImageUrl,
  IMAGE_TYPES,
  isImageDataUrl,
  MAX_IMAGE_URL_LENGTH,
} from "@/lib/image-data";
import type { SelectedImage } from "@/types/photobooth";

type CaptureRequest = { stream?: MediaStream; reader?: FileReader };

function stopTracks(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

export const usePhotoboothCapture = () => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const captureRequest = useRef<CaptureRequest | null>(null);

  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [selectedImage, setSelectedImage] = useState<SelectedImage | null>(
    null,
  );
  const [captureError, setCaptureError] = useState("");
  const [isDragActive, setDragActive] = useState(false);

  const releaseCapture = useCallback(() => {
    const request = captureRequest.current;
    captureRequest.current = null;
    request?.reader?.abort();
    if (request?.stream) stopTracks(request.stream);
  }, []);

  const stopCapture = useCallback(() => {
    releaseCapture();
    setCameraStream(null);
  }, [releaseCapture]);

  useEffect(() => releaseCapture, [releaseCapture]);

  useEffect(() => {
    if (!cameraStream || !videoRef.current) return;

    const video = videoRef.current;
    video.srcObject = cameraStream;
    const onFailure = () => {
      if (captureRequest.current?.stream !== cameraStream) return;
      stopCapture();
      setCaptureError("Camera preview stopped. Try again or upload an image.");
    };
    const tracks = cameraStream.getVideoTracks();
    for (const track of tracks) track.addEventListener("ended", onFailure);
    video.play().catch(onFailure);

    return () => {
      for (const track of tracks) track.removeEventListener("ended", onFailure);
      if (video.srcObject === cameraStream) {
        video.srcObject = null;
      }
    };
  }, [cameraStream, stopCapture]);

  const resetCapture = useCallback(() => {
    setSelectedImage(null);
    setCaptureError("");
    stopCapture();
  }, [stopCapture]);

  const startCamera = useCallback(async () => {
    setCaptureError("");
    setSelectedImage(null);
    stopCapture();

    const request: CaptureRequest = {};
    captureRequest.current = request;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: false,
      });
      // A file upload, another camera request or navigation may have won the race.
      if (captureRequest.current !== request) {
        stopTracks(stream);
        return;
      }
      request.stream = stream;
      setCameraStream(stream);
    } catch {
      if (captureRequest.current !== request) return;
      captureRequest.current = null;
      setCaptureError("Camera access failed. You can still upload an image.");
    }
  }, [stopCapture]);

  const takePhoto = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    if (
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0
    ) {
      setCaptureError("Camera is still getting ready.");
      return;
    }

    const width = video.videoWidth;
    const height = video.videoHeight;
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d");
    if (!context) return;

    // Keep captured output consistent with the mirrored camera preview.
    context.save();
    context.translate(width, 0);
    context.scale(-1, 1);
    context.drawImage(video, 0, 0, width, height);
    context.restore();

    const dataUrl = canvas.toDataURL("image/png");
    // The data URL is the only copy needed after capture.
    canvas.width = 0;
    if (dataUrl.length > MAX_IMAGE_URL_LENGTH || !isImageDataUrl(dataUrl)) {
      setCaptureError(
        "Unable to prepare the photo. Try uploading a smaller image.",
      );
      return;
    }
    setCaptureError("");
    setSelectedImage({ dataUrl, source: "camera" });
    stopCapture();
  }, [stopCapture]);

  const openUploadPicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleUploadFile = useCallback(
    async (file: File) => {
      resetCapture();
      if (!IMAGE_TYPES.includes(file.type) || !file.size) {
        setCaptureError("Choose a PNG, JPEG or WebP image.");
        return;
      }
      if (!fitsImageUrl(file)) {
        setCaptureError("Image is too large. Choose a photo under 15 MiB.");
        return;
      }
      const reader = new FileReader();
      const request = { reader };
      captureRequest.current = request;
      try {
        const dataUrl = await readFileAsDataUrl(reader, file);
        if (captureRequest.current !== request) return;
        if (!isImageDataUrl(dataUrl)) throw new Error("Invalid image");
        const preview = new Image();
        preview.src = dataUrl;
        await preview.decode();
        if (captureRequest.current === request) {
          setSelectedImage({ dataUrl, source: "upload" });
        }
      } catch {
        if (captureRequest.current === request) {
          setCaptureError("Unable to read this image. Choose another photo.");
        }
      } finally {
        if (captureRequest.current === request) captureRequest.current = null;
      }
    },
    [resetCapture],
  );

  const onFileChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file) return;

      event.target.value = "";
      await handleUploadFile(file);
    },
    [handleUploadFile],
  );

  const onDragOver = useCallback((event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragActive(true);
  }, []);

  const onDragLeave = useCallback((event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    if (
      !(event.relatedTarget instanceof Node) ||
      !event.currentTarget.contains(event.relatedTarget)
    ) {
      setDragActive(false);
    }
  }, []);

  const onDrop = useCallback(
    async (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      setDragActive(false);
      const file = event.dataTransfer.files?.[0];
      if (!file) return;
      await handleUploadFile(file);
    },
    [handleUploadFile],
  );

  return {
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
  };
};
