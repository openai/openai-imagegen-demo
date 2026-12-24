import type { ChangeEvent, DragEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { readFileAsDataUrl } from "@/lib/browser/file-utils";
import type { SelectedImage } from "@/types/photobooth";

type CameraRequest = { stream?: MediaStream };

function stopTracks(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

export const usePhotoboothCapture = () => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraRequest = useRef<CameraRequest | null>(null);

  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [selectedImage, setSelectedImage] = useState<SelectedImage | null>(
    null,
  );
  const [captureError, setCaptureError] = useState("");
  const [isDragActive, setDragActive] = useState(false);

  const releaseCamera = useCallback(() => {
    const stream = cameraRequest.current?.stream;
    cameraRequest.current = null;
    if (stream) stopTracks(stream);
  }, []);

  useEffect(() => releaseCamera, [releaseCamera]);

  useEffect(() => {
    if (!cameraStream || !videoRef.current) return;

    const video = videoRef.current;
    video.srcObject = cameraStream;
    video.play().catch(() => {
      if (video.srcObject === cameraStream) {
        setCaptureError("Unable to start camera preview.");
      }
    });

    return () => {
      if (video.srcObject === cameraStream) {
        video.srcObject = null;
      }
    };
  }, [cameraStream]);

  const stopCamera = useCallback(() => {
    releaseCamera();
    setCameraStream(null);
  }, [releaseCamera]);

  const resetCapture = useCallback(() => {
    setSelectedImage(null);
    setCaptureError("");
    stopCamera();
  }, [stopCamera]);

  const startCamera = useCallback(async () => {
    setCaptureError("");
    setSelectedImage(null);
    stopCamera();

    const request: CameraRequest = {};
    cameraRequest.current = request;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: false,
      });
      // A file upload, another camera request or navigation may have won the race.
      if (cameraRequest.current !== request) {
        stopTracks(stream);
        return;
      }
      request.stream = stream;
      setCameraStream(stream);
    } catch {
      if (cameraRequest.current !== request) return;
      cameraRequest.current = null;
      setCaptureError("Camera access failed. You can still upload an image.");
    }
  }, [stopCamera]);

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

    setCaptureError("");
    setSelectedImage({
      dataUrl: canvas.toDataURL("image/png"),
      source: "camera",
    });
    stopCamera();
  }, [stopCamera]);

  const openUploadPicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleUploadFile = useCallback(
    async (file: File) => {
      if (!file.type.startsWith("image/")) {
        setCaptureError("Please drop or upload an image file.");
        return;
      }

      try {
        const dataUrl = await readFileAsDataUrl(file);
        setSelectedImage({ dataUrl, source: "upload" });
        setCaptureError("");
        stopCamera();
      } catch {
        setCaptureError("Unable to process uploaded image.");
      }
    },
    [stopCamera],
  );

  const onFileChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file) return;

      await handleUploadFile(file);
      event.target.value = "";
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
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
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
