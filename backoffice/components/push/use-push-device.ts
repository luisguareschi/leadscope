"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  detectPushEnvironment,
  getBrowserPushSubscription,
  serializePushSubscription,
  subscribeBrowserPush,
  unsubscribeBrowserPush,
  type PushEnvironment,
} from "@/lib/push";
import {
  useDeletePushSubscription,
  usePushStatus,
  useRegisterPushSubscription,
  useSendTestPush,
  useUpdatePushPreferences,
} from "@/lib/queries";
import type { PushPreferences } from "@/lib/types";

export function usePushDevice(enabled = true) {
  const [environment, setEnvironment] = useState<PushEnvironment>({
    kind: "loading",
  });
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [browserChecked, setBrowserChecked] = useState(false);
  const [toggling, setToggling] = useState(false);

  const register = useRegisterPushSubscription();
  const { mutateAsync: registerSubscription } = register;
  const remove = useDeletePushSubscription();
  const updatePrefs = useUpdatePushPreferences();
  const sendTest = useSendTestPush();

  const status = usePushStatus(endpoint, enabled && browserChecked);

  const refreshBrowserState = useCallback(async () => {
    const env = detectPushEnvironment();
    setEnvironment(env);
    if (env.kind === "ready") {
      const sub = await getBrowserPushSubscription();
      setEndpoint(sub?.endpoint ?? null);
    } else {
      setEndpoint(null);
    }
    setBrowserChecked(true);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const load = async () => {
      const env = detectPushEnvironment();
      const sub =
        env.kind === "ready" ? await getBrowserPushSubscription() : null;
      if (!active) return;
      setEnvironment(env);
      setEndpoint(sub?.endpoint ?? null);
      setBrowserChecked(true);
    };
    void load();
    return () => {
      active = false;
    };
  }, [enabled]);

  // Re-sync with the server if the browser rotated push keys in the service worker.
  useEffect(() => {
    if (
      !enabled ||
      typeof navigator === "undefined" ||
      !("serviceWorker" in navigator)
    ) {
      return;
    }
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== "leadscope:push-subscription-changed") return;
      void (async () => {
        const sub = await getBrowserPushSubscription();
        const serialized = sub ? serializePushSubscription(sub) : null;
        if (!serialized) return;
        setEndpoint(serialized.endpoint);
        try {
          await registerSubscription(serialized);
        } catch {
          // Next status check will show the device needs re-enabling.
        }
      })();
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => {
      navigator.serviceWorker.removeEventListener("message", onMessage);
    };
  }, [enabled, registerSubscription]);

  const subscribedOnThisDevice =
    Boolean(endpoint) && status.data?.subscribedOnThisDevice === true;

  const enable = useCallback(async (): Promise<boolean> => {
    const vapidPublicKey = status.data?.vapidPublicKey;
    if (!vapidPublicKey) {
      toast.error(
        "Las notificaciones push no están configuradas en este servidor.",
      );
      return false;
    }
    setToggling(true);
    try {
      const result = await subscribeBrowserPush(vapidPublicKey);
      if (result.status === "denied") {
        setEnvironment(detectPushEnvironment());
        if (result.permission === "denied") {
          toast.error(
            "Bloqueaste las notificaciones en este navegador. Habilítalas desde la configuración del sitio.",
          );
        }
        return false;
      }
      if (result.status === "error") {
        toast.error(result.message);
        return false;
      }
      await registerSubscription(result.subscription);
      setEndpoint(result.subscription.endpoint);
      setEnvironment(detectPushEnvironment());
      toast.success("Notificaciones activadas en este dispositivo.");
      return true;
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "No se pudieron activar las notificaciones.",
      );
      return false;
    } finally {
      setToggling(false);
    }
  }, [status.data?.vapidPublicKey, registerSubscription]);

  const disable = useCallback(async (): Promise<boolean> => {
    setToggling(true);
    try {
      const removedEndpoint = (await unsubscribeBrowserPush()) ?? endpoint;
      if (removedEndpoint) {
        await remove.mutateAsync(removedEndpoint);
      }
      setEndpoint(null);
      setEnvironment(detectPushEnvironment());
      toast.success("Notificaciones desactivadas en este dispositivo.");
      return true;
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "No se pudieron desactivar las notificaciones.",
      );
      return false;
    } finally {
      setToggling(false);
    }
  }, [endpoint, remove]);

  const updatePreference = useCallback(
    async (patch: Partial<PushPreferences>) => {
      try {
        await updatePrefs.mutateAsync(patch);
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : "No se pudo guardar tu preferencia.",
        );
      }
    },
    [updatePrefs],
  );

  const test = useCallback(async () => {
    try {
      const result = await sendTest.mutateAsync(endpoint ?? undefined);
      if (result.sent > 0) {
        toast.success("Notificación de prueba enviada.");
      } else if (result.removed > 0) {
        await refreshBrowserState();
        toast.error(
          "La suscripción de este dispositivo expiró. Vuelve a activar las notificaciones.",
        );
      } else {
        toast.error("No se pudo entregar la notificación de prueba.");
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "No se pudo enviar la notificación de prueba.",
      );
    }
  }, [endpoint, sendTest, refreshBrowserState]);

  return {
    environment,
    browserChecked,
    endpoint,
    status,
    subscribedOnThisDevice,
    toggling: toggling || register.isPending || remove.isPending,
    updatingPrefs: updatePrefs.isPending,
    testing: sendTest.isPending,
    enable,
    disable,
    updatePreference,
    test,
  };
}
