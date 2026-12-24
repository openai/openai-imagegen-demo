"use client";

import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useRef,
} from "react";
import type { PhotoboothRequestPayload } from "@/types/photobooth";

const PendingRequest =
  createContext<RefObject<PhotoboothRequestPayload | null> | null>(null);

// Keep portraits in this tab's React tree only. The results page consumes
// the request once so reloading or duplicating a tab cannot repeat paid edits.
export function PendingRequestProvider({ children }: { children: ReactNode }) {
  const request = useRef<PhotoboothRequestPayload | null>(null);
  useEffect(() => {
    try {
      // Remove portraits left in the tab by older versions.
      sessionStorage.removeItem("photobooth.request");
    } catch {
      // Storage is optional.
    }
  }, []);
  return <PendingRequest value={request}>{children}</PendingRequest>;
}

export function usePendingRequest() {
  const request = useContext(PendingRequest);
  if (!request) throw new Error("Missing PendingRequestProvider");
  return request;
}
