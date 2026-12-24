import { useEffect, useRef, useState } from "react";
import { usePendingRequest } from "@/components/photobooth/pending-request";
import { buildInitialResultCards } from "@/lib/photobooth-results";
import {
  ImagegenSessionError,
  type ImagegenStreamEventName,
  streamImagegenStyles,
} from "@/services/imagegen-api";
import type { PhotoboothRequestPayload, ResultCard } from "@/types/photobooth";

export const usePhotoboothResults = () => {
  const pendingRequest = usePendingRequest();
  const initialized = useRef(false);
  const [requestData, setRequestData] =
    useState<PhotoboothRequestPayload | null>(null);
  const [cards, setCards] = useState<ResultCard[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const imageFailed = (failedCard: ResultCard) => {
    setCards((current) =>
      current.map((card) => {
        // A newer preview or final may already have replaced this image.
        if (card !== failedCard) return card;
        if (card.status !== "done") return { ...card, partialImageUrl: null };
        return {
          ...card,
          status: "error",
          finalImageUrl: null,
          partialImageUrl: null,
          error: "Unable to display the final image. Retry this style.",
        };
      }),
    );
  };

  const retryFailedStyles = () => {
    if (loading || !requestData) return;
    const styleIds = cards
      .filter((card) => card.status === "error")
      .map((card) => card.styleId);
    if (!styleIds.length) return;
    setLoading(true);
    setRequestData({ ...requestData, styleIds });
  };

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const request = pendingRequest.current;
    pendingRequest.current = null;
    if (!request) {
      setError("There is no pending photo. Start from the home page.");
      setLoading(false);
      return;
    }

    setRequestData(request);
  }, [pendingRequest]);

  useEffect(() => {
    if (!requestData) return;

    const controller = new AbortController();
    let failureCode: string | undefined;
    let failureMessage = "No final image received. Retry the failed styles.";
    setCards((previousCards) => {
      const freshCards = buildInitialResultCards(requestData.styleIds);
      return previousCards.length
        ? previousCards.map(
            (card) =>
              freshCards.find((fresh) => fresh.styleId === card.styleId) ??
              card,
          )
        : freshCards;
    });
    setError("");
    setLoading(true);

    const applyEvent = (
      eventName: ImagegenStreamEventName,
      payload: Record<string, unknown>,
    ) => {
      if (controller.signal.aborted) return;
      const { styleId, imageDataUrl } = payload;
      if (!eventName.startsWith("style-")) return;

      setCards((previousCards) =>
        previousCards.map((card) => {
          if (card.styleId !== styleId) return card;

          if (eventName === "style-start") {
            return {
              ...card,
              status: "streaming",
              error: null,
            };
          }

          if (
            eventName === "style-partial" &&
            typeof imageDataUrl === "string"
          ) {
            return {
              ...card,
              status: "streaming",
              partialImageUrl: imageDataUrl,
            };
          }

          if (eventName === "style-final" && typeof imageDataUrl === "string") {
            return {
              ...card,
              status: "done",
              finalImageUrl: imageDataUrl,
              partialImageUrl: imageDataUrl,
              error: null,
            };
          }

          if (eventName === "style-error") {
            return {
              ...card,
              status: "error",
              errorCode:
                typeof payload.code === "string" ? payload.code : undefined,
              partialImageUrl: null,
              error:
                typeof payload.message === "string"
                  ? payload.message
                  : "Style generation failed.",
            };
          }

          return card;
        }),
      );
    };

    streamImagegenStyles({
      model: requestData.model,
      complexity: requestData.complexity,
      imageDataUrl: requestData.imageDataUrl,
      styleIds: requestData.styleIds,
      signal: controller.signal,
      onEvent: applyEvent,
    })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        const message = cause instanceof Error ? cause.message : "";
        failureMessage =
          /network\s*error|failed to fetch|load failed|network request failed/i.test(
            message,
          )
            ? "Connection lost while generating images. Check that the app is running, then retry the failed styles."
            : message || "Failed to generate styles. Retry the failed styles.";
        setError(failureMessage);
        if (cause instanceof ImagegenSessionError) {
          failureCode = cause.code;
          failureMessage = "Generation stopped.";
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setCards((previousCards) =>
            previousCards.map((card) =>
              card.status === "queued" || card.status === "streaming"
                ? {
                    ...card,
                    status: "error",
                    partialImageUrl: null,
                    error: failureMessage,
                    errorCode: failureCode,
                  }
                : card,
            ),
          );
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [requestData]);

  return {
    cards,
    error,
    loading,
    retryFailedStyles,
    imageFailed,
    modelUnavailable: cards.some(
      (card) => card.errorCode === "model_unavailable",
    ),
    model: requestData?.model ?? null,
  };
};
