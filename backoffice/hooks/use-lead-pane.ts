"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

export type LeadPaneMode = "tabs" | "sheet" | "docked";
export type MobileView = "chat" | "lead";

const DESKTOP_MEDIA = "(min-width: 1024px)";
/** Minimum width of the thread detail workspace (chat + lead) to dock Lead inline beside Chat. */
export const DOCKED_LEAD_MIN_WIDTH = 760;
const STORAGE_KEY = "leadscope:thread-lead-open";

const dockedListeners = new Set<() => void>();
let memoryDockedOpen: boolean | null = null;
let lastCanDock = true;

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
    if (event.key === STORAGE_KEY || event.key === null) {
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

export function useDesktopViewport(): boolean {
  return useSyncExternalStore(subscribeDesktop, isDesktopViewport, () => true);
}

export function useLeadPane() {
  const isDesktop = useDesktopViewport();
  const dockedOpen = useSyncExternalStore(
    subscribeDockedOpen,
    readDockedOpen,
    () => true,
  );
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [canDock, setCanDock] = useState(() => lastCanDock);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [mobileView, setMobileView] = useState<MobileView>("chat");

  useEffect(() => {
    const mql = window.matchMedia(DESKTOP_MEDIA);
    const onChange = (event: MediaQueryListEvent) => {
      if (!event.matches) setSheetOpen(false);
    };
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!container || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width !== undefined) {
        const nextCanDock = width >= DOCKED_LEAD_MIN_WIDTH;
        lastCanDock = nextCanDock;
        setCanDock(nextCanDock);
        if (nextCanDock) setSheetOpen(false);
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [container]);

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
    containerRef: setContainer,
    mode,
    mobileView,
    setMobileView,
    isLeadVisible,
    toggleLead,
    openLead,
    closeSheet,
  };
}
