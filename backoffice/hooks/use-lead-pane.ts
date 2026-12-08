"use client";

import {
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";

export type LeadPaneMode = "tabs" | "sheet" | "docked";
export type MobileView = "chat" | "lead";

const DESKTOP_MEDIA = "(min-width: 1024px)";
/** Minimum width of the thread detail workspace (chat + lead) to dock Lead inline beside Chat. */
export const DOCKED_LEAD_MIN_WIDTH = 760;
const STORAGE_KEY = "leadscope:thread-lead-open";

const dockedListeners = new Set<() => void>();
let memoryDockedOpen: boolean | null = null;

function readDockedOpen(): boolean {
  if (memoryDockedOpen !== null) return memoryDockedOpen;
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

function writeDockedOpen(open: boolean) {
  memoryDockedOpen = open;
  try {
    window.localStorage.setItem(STORAGE_KEY, open ? "1" : "0");
  } catch {
    // Fallback stays in memoryDockedOpen when storage is unavailable.
  }
  for (const listener of dockedListeners) listener();
}

function subscribeDockedOpen(onChange: () => void) {
  dockedListeners.add(onChange);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) {
      memoryDockedOpen = null;
      onChange();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    dockedListeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

function subscribeDesktop(onChange: () => void) {
  const mql = window.matchMedia(DESKTOP_MEDIA);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}

function isDesktopViewport(): boolean {
  return window.matchMedia(DESKTOP_MEDIA).matches;
}

export function useLeadPane(containerRef: RefObject<HTMLElement | null>) {
  const isDesktop = useSyncExternalStore(
    subscribeDesktop,
    isDesktopViewport,
    () => true,
  );
  const dockedOpen = useSyncExternalStore(
    subscribeDockedOpen,
    readDockedOpen,
    () => true,
  );
  const [canDock, setCanDock] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [mobileView, setMobileView] = useState<MobileView>("chat");

  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width !== undefined) {
        setCanDock(width >= DOCKED_LEAD_MIN_WIDTH);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [containerRef]);

  const mode: LeadPaneMode = !isDesktop ? "tabs" : canDock ? "docked" : "sheet";

  const isLeadVisible =
    mode === "docked"
      ? dockedOpen
      : mode === "sheet"
        ? sheetOpen
        : mobileView === "lead";

  const toggleLead = useCallback(() => {
    if (mode === "docked") {
      writeDockedOpen(!readDockedOpen());
      return;
    }
    if (mode === "sheet") {
      setSheetOpen((open) => !open);
      return;
    }
    setMobileView((view) => (view === "lead" ? "chat" : "lead"));
  }, [mode]);

  const openLead = useCallback(() => {
    if (mode === "docked") {
      writeDockedOpen(true);
      return;
    }
    if (mode === "sheet") {
      setSheetOpen(true);
      return;
    }
    setMobileView("lead");
  }, [mode]);

  const closeSheet = useCallback(() => {
    setSheetOpen(false);
  }, []);

  return {
    mode,
    mobileView,
    setMobileView,
    isLeadVisible,
    toggleLead,
    openLead,
    closeSheet,
  };
}
