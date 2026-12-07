"use client";

import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import {
  clearPushOwner,
  getBrowserPushSubscription,
  readPushOwner,
  serializePushSubscription,
  unsubscribeBrowserPush,
  writePushOwner,
} from "@/lib/push";
import { useRegisterPushSubscription } from "@/lib/queries";

/**
 * Always mounted inside the authenticated panel shell:
 * 1. Prevents cross-user notification leaks on shared browsers when a previous session expired
 *    without an explicit sign-out.
 * 2. Reconciles browser push subscriptions rotated in the background (`pushsubscriptionchange`).
 */
export function PushLifecycleSync() {
  const { email } = useAuth();
  const { mutateAsync: registerSubscription } = useRegisterPushSubscription();

  useEffect(() => {
    if (!email) return;
    const currentEmail = email.toLowerCase();
    let active = true;

    const reconcile = async () => {
      const sub = await getBrowserPushSubscription();
      if (!active) return;
      const owner = readPushOwner();
      if (!sub) {
        if (owner?.email === currentEmail) clearPushOwner();
        return;
      }
      if (owner && owner.email !== currentEmail) {
        // Another account left an active browser subscription without signing out cleanly.
        await unsubscribeBrowserPush();
        clearPushOwner();
        return;
      }
      if (
        owner &&
        owner.email === currentEmail &&
        owner.endpoint !== sub.endpoint
      ) {
        const serialized = serializePushSubscription(sub);
        if (!serialized) return;
        try {
          await registerSubscription(serialized);
          if (active) writePushOwner(currentEmail, serialized.endpoint);
        } catch {
          // Status check in the Notifications dialog will show the device needs re-enabling.
        }
      }
    };

    void reconcile();

    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return () => {
        active = false;
      };
    }
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== "leadscope:push-subscription-changed") return;
      void (async () => {
        const owner = readPushOwner();
        if (owner?.email !== currentEmail) return;
        const sub = await getBrowserPushSubscription();
        const serialized = sub ? serializePushSubscription(sub) : null;
        if (!serialized) return;
        try {
          await registerSubscription(serialized);
          writePushOwner(currentEmail, serialized.endpoint);
        } catch {
          // Next boot or dialog open will reconcile.
        }
      })();
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => {
      active = false;
      navigator.serviceWorker.removeEventListener("message", onMessage);
    };
  }, [email, registerSubscription]);

  return null;
}
