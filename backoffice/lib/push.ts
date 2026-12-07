"use client";

import type { PushSubscriptionInput } from "./types";

export type PushEnvironment =
  | { kind: "loading" }
  | { kind: "ios_install_required" }
  | { kind: "unsupported" }
  | { kind: "insecure_context" }
  | { kind: "ready"; permission: NotificationPermission };

const BANNER_DISMISSED_PREFIX = "leadscope.pushBannerDismissed.";
const PUSH_OWNER_KEY = "leadscope.pushOwner";
const SW_READY_TIMEOUT_MS = 5_000;

export type PushOwnerRecord = {
  email: string;
  endpoint: string;
};

export function readPushOwner(): PushOwnerRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const raw: unknown = JSON.parse(
      window.localStorage.getItem(PUSH_OWNER_KEY) ?? "null",
    );
    if (
      typeof raw === "object" &&
      raw !== null &&
      typeof (raw as Record<string, unknown>).email === "string" &&
      typeof (raw as Record<string, unknown>).endpoint === "string"
    ) {
      const record = raw as PushOwnerRecord;
      return {
        email: record.email.toLowerCase(),
        endpoint: record.endpoint,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function writePushOwner(email: string, endpoint: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      PUSH_OWNER_KEY,
      JSON.stringify({ email: email.toLowerCase(), endpoint }),
    );
  } catch {
    // Storage blocked.
  }
}

export function clearPushOwner(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(PUSH_OWNER_KEY);
  } catch {
    // Nothing stored.
  }
}

function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
}

export function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    window.matchMedia("(display-mode: standalone)").matches
  );
}

/**
 * Detects whether this browser can subscribe to Web Push. On iOS, checks standalone mode rather
 * than browser brand so PWAs installed from Safari, Chrome, Edge, or Firefox work identically.
 */
export function detectPushEnvironment(): PushEnvironment {
  if (typeof window === "undefined") return { kind: "loading" };
  if (isIosDevice() && !isStandaloneDisplay()) {
    return { kind: "ios_install_required" };
  }
  if (!window.isSecureContext) return { kind: "insecure_context" };
  if (
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    return { kind: "unsupported" };
  }
  return { kind: "ready", permission: Notification.permission };
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

function bufferToBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return "";
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return window
    .btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function shortDeviceLabel(): string {
  if (typeof navigator === "undefined") return "Navegador";
  const ua = navigator.userAgent;
  const browser =
    /CriOS|Chrome/i.test(ua) && !/Edg/i.test(ua)
      ? "Chrome"
      : /Edg/i.test(ua)
        ? "Edge"
        : /FxiOS|Firefox/i.test(ua)
          ? "Firefox"
          : /Safari/i.test(ua)
            ? "Safari"
            : "Navegador";
  const os = /iPhone/i.test(ua)
    ? "iPhone"
    : /iPad/i.test(ua) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
      ? "iPad"
      : /Android/i.test(ua)
        ? "Android"
        : /Mac OS X/i.test(ua)
          ? "macOS"
          : /Windows/i.test(ua)
            ? "Windows"
            : /Linux/i.test(ua)
              ? "Linux"
              : "";
  return os ? `${browser} en ${os}` : browser;
}

async function serviceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing?.active) return existing;
  if (!existing) {
    await navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .catch(() => {});
  }
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) =>
      window.setTimeout(() => resolve(null), SW_READY_TIMEOUT_MS),
    ),
  ]);
}

export async function getBrowserPushSubscription(): Promise<PushSubscription | null> {
  if (typeof window === "undefined" || !("PushManager" in window)) return null;
  const reg = await serviceWorkerRegistration();
  if (!reg?.pushManager) return null;
  return reg.pushManager.getSubscription();
}

export function serializePushSubscription(
  sub: PushSubscription,
): PushSubscriptionInput | null {
  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh || bufferToBase64Url(sub.getKey("p256dh"));
  const auth = json.keys?.auth || bufferToBase64Url(sub.getKey("auth"));
  if (!sub.endpoint || !p256dh || !auth) return null;
  return {
    endpoint: sub.endpoint,
    keys: { p256dh, auth },
    userAgent: shortDeviceLabel(),
  };
}

export type SubscribeBrowserResult =
  | { status: "subscribed"; subscription: PushSubscriptionInput }
  | { status: "denied"; permission: NotificationPermission }
  | { status: "error"; message: string };

/** Must be invoked directly from a click/tap handler so Safari and iOS allow the permission prompt. */
export async function subscribeBrowserPush(
  vapidPublicKey: string,
  options?: { forceResubscribe?: boolean },
): Promise<SubscribeBrowserResult> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return { status: "denied", permission };
  }
  const reg = await serviceWorkerRegistration();
  if (!reg?.pushManager) {
    return {
      status: "error",
      message:
        "El service worker todavía no está listo. Recarga la página e inténtalo de nuevo.",
    };
  }
  const normalizedKey = vapidPublicKey.replace(/=+$/, "");
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    const existingKey = bufferToBase64Url(
      sub.options?.applicationServerKey ?? null,
    );
    if (
      options?.forceResubscribe ||
      (existingKey && existingKey !== normalizedKey)
    ) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
    }
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    });
  }
  const serialized = serializePushSubscription(sub);
  if (!serialized) {
    return {
      status: "error",
      message: "El navegador no devolvió claves válidas para notificaciones.",
    };
  }
  return { status: "subscribed", subscription: serialized };
}

export async function unsubscribeBrowserPush(): Promise<string | null> {
  const sub = await getBrowserPushSubscription();
  if (!sub) return null;
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => {});
  return endpoint;
}

export function isPushBannerDismissed(email: string | null): boolean {
  if (!email || typeof window === "undefined") return true;
  try {
    return (
      window.localStorage.getItem(
        `${BANNER_DISMISSED_PREFIX}${email.toLowerCase()}`,
      ) === "1"
    );
  } catch {
    return true;
  }
}

export function dismissPushBanner(email: string | null): void {
  if (!email || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      `${BANNER_DISMISSED_PREFIX}${email.toLowerCase()}`,
      "1",
    );
  } catch {
    // Storage blocked: the banner hides for this render via component state.
  }
}
