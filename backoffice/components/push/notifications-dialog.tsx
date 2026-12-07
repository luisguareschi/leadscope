"use client";

import {
  BellIcon,
  BellOffIcon,
  SendIcon,
  ShareIcon,
  SmartphoneIcon,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { useIsMobile } from "@/hooks/use-mobile";
import type { PushPreferences } from "@/lib/types";
import { usePushDevice } from "./use-push-device";

const PREFERENCE_ROWS: Array<{
  key: keyof PushPreferences;
  label: string;
  hint: string;
}> = [
  {
    key: "needsHuman",
    label: "Un lead pide hablar con un asesor o el bot falla",
    hint: "Avisa cuando el hilo queda marcado en Requiere asesor.",
  },
  {
    key: "handedOff",
    label: "El bot termina de calificar a un lead",
    hint: "Avisa cuando pasa a Por contactar, listo para llamar.",
  },
  {
    key: "pausedReply",
    label: "Responde un lead que ya atiende una persona",
    hint: "Cuando el asistente está pausado. Si el hilo tiene asignado, solo avisa a esa persona.",
  },
  {
    key: "newLead",
    label: "Llega un lead nuevo por primera vez",
    hint: "Avisa desde el primer mensaje o formulario, aunque el bot todavía responda.",
  },
];

function otherDevicesNote(
  total: number,
  subscribedHere: boolean,
): string | null {
  const others = subscribedHere ? Math.max(0, total - 1) : total;
  if (others === 0) return null;
  if (subscribedHere) {
    return others === 1
      ? "También activas en 1 otro dispositivo."
      : `También activas en ${others} otros dispositivos.`;
  }
  return others === 1
    ? "Ya tienes 1 otro dispositivo activado."
    : `Ya tienes ${others} otros dispositivos activados.`;
}

export function NotificationsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const isMobile = useIsMobile();
  const push = usePushDevice(open);
  const data = push.status.data;
  const loading = !push.browserChecked || push.status.isPending;
  const otherDevices = data
    ? otherDevicesNote(data.subscriptionCount, push.subscribedOnThisDevice)
    : null;

  const title = (
    <>
      <BellIcon className="size-4 text-muted-foreground" />
      Notificaciones
    </>
  );
  const description =
    "Recibe avisos en este dispositivo aunque no tengas LeadScope abierto.";

  const body = loading ? (
    <div className="flex items-center justify-center py-8">
      <Spinner className="size-5 text-muted-foreground" />
    </div>
  ) : push.status.isError ? (
    <Alert variant="destructive">
      <AlertTitle>No se pudo cargar la configuración</AlertTitle>
      <AlertDescription>{push.status.error.message}</AlertDescription>
    </Alert>
  ) : !data?.configured ? (
    <Alert>
      <BellOffIcon />
      <AlertTitle>No disponibles todavía</AlertTitle>
      <AlertDescription>
        Las notificaciones push aún no están configuradas en este servidor.
      </AlertDescription>
    </Alert>
  ) : (
    <div className="flex flex-col gap-5">
      {push.environment.kind === "ios_install_required" ? (
        <Alert>
          <SmartphoneIcon />
          <AlertTitle>Instala LeadScope en tu pantalla de inicio</AlertTitle>
          <AlertDescription className="space-y-1.5">
            <p>
              En iPhone y iPad, las notificaciones solo funcionan cuando abres
              la app instalada.
            </p>
            <p className="flex items-start gap-1.5 text-foreground">
              <ShareIcon className="mt-0.5 size-3.5 shrink-0" />
              <span>
                Toca Compartir en tu navegador, elige Agregar a pantalla de
                inicio y ábrela desde ese ícono.
              </span>
            </p>
          </AlertDescription>
        </Alert>
      ) : push.environment.kind === "unsupported" ||
        push.environment.kind === "insecure_context" ? (
        <Alert>
          <BellOffIcon />
          <AlertTitle>Navegador no compatible</AlertTitle>
          <AlertDescription>
            Este navegador no soporta notificaciones push en esta página.
          </AlertDescription>
        </Alert>
      ) : push.environment.kind === "ready" &&
        push.environment.permission === "denied" ? (
        <Alert variant="destructive">
          <BellOffIcon />
          <AlertTitle>Permiso bloqueado en este navegador</AlertTitle>
          <AlertDescription>
            Bloqueaste las notificaciones para LeadScope. Habilítalas en la
            configuración de permisos de tu navegador y recarga la página.
          </AlertDescription>
        </Alert>
      ) : (
        <div className="flex flex-col gap-3 rounded-xl bg-muted/40 p-4 ring-1 ring-border/60">
          <div className="flex items-center justify-between gap-4">
            <div className="flex min-w-0 flex-col gap-0.5">
              <Label
                htmlFor="push-device-toggle"
                className="text-sm font-medium"
              >
                Activar en este dispositivo
              </Label>
              <p className="text-xs text-muted-foreground">
                {push.subscribedOnThisDevice
                  ? "Este dispositivo recibirá avisos."
                  : "Desactivadas en este navegador."}
                {otherDevices ? ` ${otherDevices}` : ""}
              </p>
            </div>
            <Switch
              id="push-device-toggle"
              checked={push.subscribedOnThisDevice}
              disabled={
                push.toggling ||
                (!data.canSubscribe && !push.subscribedOnThisDevice)
              }
              onCheckedChange={(checked) => {
                if (checked) void push.enable();
                else void push.disable();
              }}
            />
          </div>
          {push.subscribedOnThisDevice ? (
            <div className="flex justify-end">
              <Button
                size="sm"
                variant="outline"
                disabled={push.testing}
                onClick={() => void push.test()}
              >
                {push.testing ? <Spinner /> : <SendIcon />}
                Enviar prueba
              </Button>
            </div>
          ) : null}
        </div>
      )}

      {data.preferences ? (
        <>
          <Separator />
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-0.5">
              <h3 className="text-sm font-semibold">
                {data.companyName
                  ? `Avisarme en ${data.companyName} cuando`
                  : "Avisarme cuando"}
              </h3>
              <p className="text-xs text-muted-foreground">
                Estas preferencias aplican a todos tus dispositivos activados.
              </p>
            </div>
            <div className="flex flex-col divide-y divide-border/60">
              {PREFERENCE_ROWS.map((row) => (
                <div
                  key={row.key}
                  className="flex items-start justify-between gap-4 py-3 first:pt-1 last:pb-0"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <Label
                      htmlFor={`push-pref-${row.key}`}
                      className="text-sm leading-snug font-medium"
                    >
                      {row.label}
                    </Label>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {row.hint}
                    </p>
                  </div>
                  <Switch
                    id={`push-pref-${row.key}`}
                    size="sm"
                    className="mt-0.5"
                    checked={data.preferences![row.key]}
                    disabled={push.updatingPrefs}
                    onCheckedChange={(checked) => {
                      void push.updatePreference({ [row.key]: checked });
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          {data.canSubscribe
            ? "Cambia a una empresa donde seas operador para elegir qué eventos te avisan."
            : "Las notificaciones solo están disponibles para operadores de una empresa."}
        </p>
      )}
    </div>
  );

  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="bottom" className="gap-0 px-0 pt-0">
          <div
            aria-hidden
            className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/30"
          />
          <SheetHeader className="px-5 pt-3 pr-12 pb-3">
            <SheetTitle className="flex items-center gap-2 text-lg leading-tight">
              {title}
            </SheetTitle>
            <SheetDescription>{description}</SheetDescription>
          </SheetHeader>
          <div className="overflow-y-auto overscroll-contain px-5 pt-1 pb-3">
            {body}
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  );
}
