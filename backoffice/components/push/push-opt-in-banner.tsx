"use client";

import { useState } from "react";
import { BellIcon } from "lucide-react";
import { Notice } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useAuth } from "@/lib/auth";
import { dismissPushBanner, isPushBannerDismissed } from "@/lib/push";
import { NotificationsDialog } from "./notifications-dialog";
import { usePushDevice } from "./use-push-device";

export function PushOptInBanner() {
  const { email } = useAuth();
  const [dismissed, setDismissed] = useState(() =>
    isPushBannerDismissed(email),
  );
  const [dialogOpen, setDialogOpen] = useState(false);
  const push = usePushDevice(!dismissed);

  if (dismissed) return null;
  if (!push.browserChecked || push.status.isPending || !push.status.data) {
    return null;
  }

  const data = push.status.data;
  if (!data.configured || !data.preferences || push.subscribedOnThisDevice) {
    return null;
  }

  const canPromptHere =
    push.environment.kind === "ready" &&
    push.environment.permission === "default";
  const needsIosInstall = push.environment.kind === "ios_install_required";

  if (!canPromptHere && !needsIosInstall) return null;

  const dismiss = () => {
    dismissPushBanner(email);
    setDismissed(true);
  };

  return (
    <>
      <Notice
        tone="neutral"
        icon={<BellIcon />}
        title="Activa las notificaciones en este dispositivo"
        action={
          <>
            <Button size="sm" variant="ghost" onClick={dismiss}>
              Ahora no
            </Button>
            {needsIosInstall ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setDialogOpen(true)}
              >
                Cómo activarlas
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={push.toggling}
                onClick={async () => {
                  const ok = await push.enable();
                  if (ok) dismiss();
                }}
              >
                {push.toggling ? <Spinner /> : null}
                Activar
              </Button>
            )}
          </>
        }
      >
        Te avisamos cuando un lead pida un asesor, quede listo para contactar o
        responda mientras el bot está pausado.
      </Notice>
      <NotificationsDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </>
  );
}
