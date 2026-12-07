"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import {
  clearPushOwner,
  detectPushEnvironment,
  getBrowserPushSubscription,
  subscribeBrowserPush,
  unsubscribeBrowserPush,
  writePushOwner,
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
  const { email } = useAuth();
  const [environment, setEnvironment] = useState<PushEnvironment>({
    kind: "loading",
  });
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [browserChecked, setBrowserChecked] = useState(false);
  const [toggling, setToggling] = useState(false);

  const register = useRegisterPushSubscription();
  const { mutateAsync: registerSubscription } = register;
  const remove = useDeletePushSubscription();
  const { mutateAsync: deleteSubscription } = remove;
  const updatePrefs = useUpdatePushPreferences();
  const { mutateAsync: savePreferences } = updatePrefs;
  const sendTest = useSendTestPush();
  const { mutateAsync: sendTestPush } = sendTest;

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
      // If the server does not recognize this device's endpoint (e.g. after 404/410 pruning or
      // VAPID key rotation), mint a fresh browser subscription instead of reusing a dead one.
      const result = await subscribeBrowserPush(vapidPublicKey, {
        forceResubscribe: !subscribedOnThisDevice,
      });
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
      if (email) writePushOwner(email, result.subscription.endpoint);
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
  }, [
    status.data?.vapidPublicKey,
    subscribedOnThisDevice,
    registerSubscription,
    email,
  ]);

  const disable = useCallback(async (): Promise<boolean> => {
    setToggling(true);
    try {
      const removedEndpoint = (await unsubscribeBrowserPush()) ?? endpoint;
      clearPushOwner();
      setEndpoint(null);
      setEnvironment(detectPushEnvironment());
      if (removedEndpoint) {
        await deleteSubscription(removedEndpoint);
      }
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
  }, [endpoint, deleteSubscription]);

  const updatePreference = useCallback(
    async (patch: Partial<PushPreferences>) => {
      try {
        await savePreferences(patch);
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : "No se pudo guardar tu preferencia.",
        );
      }
    },
    [savePreferences],
  );

  const test = useCallback(async () => {
    try {
      const result = await sendTestPush(endpoint ?? undefined);
      if (result.sent > 0) {
        toast.success("Notificación de prueba enviada.");
      } else if (result.removed > 0) {
        await unsubscribeBrowserPush();
        clearPushOwner();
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
  }, [endpoint, sendTestPush, refreshBrowserState]);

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
