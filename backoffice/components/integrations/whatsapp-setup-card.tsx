"use client";

import { useState, type FormEvent } from "react";
import { HistoryIcon } from "lucide-react";
import { toast } from "sonner";
import {
  CheckResults,
  CopyRow,
  ExternalLink,
  Guide,
  RowSkeleton,
  Step,
  TestActions,
  testStatus,
} from "@/components/integrations/integration-parts";
import { KapsoPlanPicker } from "@/components/integrations/kapso-plan-picker";
import { SecretRow } from "@/components/integrations/secret-row";
import { fromDraft, toDraft } from "@/components/settings/config-draft";
import { InlineCode, Panel, FieldRow } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { API_URL, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
  useSaveConfig,
  useSettings,
  useSyncWhatsappHistory,
  useWhatsappConnectionCheck,
} from "@/lib/queries";
import type {
  CompanySettings,
  KapsoPlan,
  SecretStatus,
  WhatsappHistorySyncResult,
} from "@/lib/types";

const RECEIVED_EVENT = "whatsapp.message.received";
const STATUS_EVENTS = [
  "whatsapp.message.sent",
  "whatsapp.message.delivered",
  "whatsapp.message.read",
  "whatsapp.message.failed",
];

const CONDITIONS = [
  {
    title: "Número propio de la empresa.",
    text: "Conecta un número propio y evita los números virtuales de Kapso (Instant setup).",
  },
  {
    title: "Cuenta en el portafolio de Meta de la empresa.",
    text: "Al conectar, selecciona el Meta Business portfolio de la empresa.",
  },
  {
    title: "Facturación directa en Meta.",
    text: 'Agrega la tarjeta de la empresa en el Billing Hub de Meta antes de conectar y no actives "Use Kapso credits".',
  },
  {
    title: "Retención de mensajes en 30 días.",
    text: "En planes de pago de Kapso, configura Project settings → Message retention en 30 días.",
  },
  {
    title: "Transcripción de audios activa.",
    text: "Verifica en Project settings de Kapso que la transcripción automática de notas de voz entrantes esté activada para que el asistente pueda entender audios sin servicios externos.",
  },
];

function PhoneNumberIdRow({ settings }: { settings: CompanySettings }) {
  const saved = settings.whatsappPhoneNumberId ?? "";
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const save = useSaveConfig();
  const dirty = draft.trim() !== saved;

  // Only the id changes: the stored config goes along unchanged, so no config version is written.
  // A save re-keys this row with the new version, so the outcome is read from the promise.
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    save
      .mutateAsync({
        config: fromDraft(toDraft(settings.config, settings.companyName)),
        whatsappPhoneNumberId: draft.trim() || null,
      })
      .then(
        (result) =>
          toast.success(
            result.changed
              ? "Phone number ID guardado."
              : "No hay cambios para guardar.",
          ),
        (cause: Error) =>
          setError(
            cause instanceof ApiError
              ? (cause.fields?.whatsappPhoneNumberId ?? cause.message)
              : cause.message,
          ),
      );
  };

  return (
    <FieldRow
      label="Phone number ID"
      hint="ID numérico del número conectado en Kapso (no es el número de teléfono)."
      htmlFor="whatsapp-phone-number-id"
      error={error ?? undefined}
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-2 sm:flex-row">
        <Input
          id="whatsapp-phone-number-id"
          value={draft}
          inputMode="numeric"
          maxLength={64}
          spellCheck={false}
          placeholder="Sin configurar"
          aria-invalid={error ? true : undefined}
          className="font-mono text-base md:text-xs"
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
        />
        {dirty ? (
          <div className="flex shrink-0 gap-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? <Spinner /> : null}
              Guardar
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setDraft(saved);
                setError(null);
              }}
            >
              Cancelar
            </Button>
          </div>
        ) : null}
      </form>
      {!saved && !dirty ? (
        <p className="text-[13px] text-muted-foreground">
          Requerido para recibir mensajes en esta empresa.
        </p>
      ) : null}
    </FieldRow>
  );
}

function syncSummary(result: WhatsappHistorySyncResult): string {
  if (result.messagesImported === 0)
    return "No se encontraron mensajes nuevos para importar.";
  return `Historial sincronizado: ${result.conversationsFound} conversaciones revisadas, ${result.threadsCreated} hilos nuevos, ${result.threadsUpdated} actualizados y ${result.messagesImported} mensajes importados.`;
}

function HistorySyncRow({ ready }: { ready: boolean }) {
  const sync = useSyncWhatsappHistory();
  const result = sync.data;

  const runSync = () =>
    sync.mutate(undefined, {
      onSuccess: (outcome) =>
        outcome.rateLimited
          ? toast.warning(
              `${syncSummary(outcome)} Kapso cortó la sincronización antes de terminar.`,
            )
          : toast.success(syncSummary(outcome)),
      onError: (error) => toast.error(error.message),
    });

  return (
    <FieldRow
      label="Historial de WhatsApp"
      hint="Importa las conversaciones de los últimos 14 días desde Kapso. Los chats nuevos entran pausados y sin escribir en HubSpot."
    >
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!ready || sync.isPending}
          onClick={runSync}
        >
          {sync.isPending ? <Spinner /> : <HistoryIcon />}
          Sincronizar historial
        </Button>
      </div>
      {!ready ? (
        <p className="text-[13px] text-muted-foreground">
          Guarda primero el Phone number ID y la clave de API de Kapso.
        </p>
      ) : null}
      {result ? (
        <div
          role="status"
          className={cn(
            "flex flex-col gap-1 rounded-xl px-4 py-3 text-[13px] ring-1",
            result.rateLimited
              ? "bg-status-warning/5 ring-status-warning/20"
              : "bg-status-ok/5 ring-status-ok/20",
          )}
        >
          <p>{syncSummary(result)}</p>
          {result.rateLimited ? (
            <p className="text-muted-foreground">
              Kapso limitó las consultas y la sincronización se cortó antes de
              terminar: solo se importaron los mensajes más recientes. Si faltan
              chats, vuelve a sincronizar en unos minutos; lo ya importado no se
              repite.
            </p>
          ) : null}
          {result.truncated ? (
            <p className="text-muted-foreground">
              Se alcanzó el límite máximo de páginas por sincronización.
            </p>
          ) : null}
        </div>
      ) : null}
    </FieldRow>
  );
}

function KapsoPlanRow({ settings }: { settings: CompanySettings }) {
  const save = useSaveConfig();

  const onSave = (kapsoPlan: KapsoPlan) => {
    const base = fromDraft(toDraft(settings.config, settings.companyName));
    return save
      .mutateAsync({
        config: {
          ...base,
          whatsapp: {
            ...base.whatsapp,
            kapsoPlan,
          },
        },
      })
      .then(
        () => {
          toast.success("Plan de Kapso guardado.");
        },
        (cause: Error) => {
          toast.error(cause.message);
        },
      );
  };

  return (
    <FieldRow
      label="Plan de Kapso"
      hint="Se usa para calcular el límite mensual de mensajes, las alertas y el gasto estimado en Métricas."
    >
      <KapsoPlanPicker
        savedPlan={settings.config.whatsapp.kapsoPlan}
        pending={save.isPending}
        compact
        onSave={onSave}
      />
    </FieldRow>
  );
}

/** Configuración → Integraciones → WhatsApp: what Kapso needs, the test, and the setup guide. */
export function WhatsappSetupCard({
  secrets,
}: {
  secrets: SecretStatus[] | undefined;
}) {
  const settings = useSettings();
  const check = useWhatsappConnectionCheck();
  const data = settings.data;
  const webhookUrl = data ? `${API_URL}${data.kapsoWebhookPath}` : null;
  const secret = (name: SecretStatus["name"]) =>
    secrets?.find((item) => item.name === name);
  const apiKey = secret("kapsoApiKey");
  const webhookSecret = secret("kapsoWebhookSecret");
  const missing =
    data && secrets
      ? [data.whatsappPhoneNumberId, apiKey?.set, webhookSecret?.set].filter(
          (value) => !value,
        ).length
      : null;

  const runCheck = () =>
    check.mutate(undefined, {
      onError: (error) => toast.error(error.message),
    });

  return (
    <Panel
      title="WhatsApp con Kapso"
      description="API oficial de WhatsApp a través de Kapso."
      actions={
        <TestActions
          status={testStatus(check.data, missing)}
          pending={check.isPending}
          onTest={runCheck}
        />
      }
    >
      {check.data ? (
        <CheckResults result={check.data} readyText="Conexión verificada." />
      ) : null}

      {data ? (
        <PhoneNumberIdRow
          key={data.currentVersions.whatsappPhoneNumberId ?? "phone-number-id"}
          settings={data}
        />
      ) : (
        <RowSkeleton />
      )}

      {apiKey ? (
        <SecretRow secret={apiKey} hint="En Kapso: Integrations → API keys." />
      ) : (
        <RowSkeleton />
      )}

      <CopyRow
        label="URL del webhook"
        hint="Agrega un webhook tipo Kapso (v2) en el número con esta URL."
        value={webhookUrl}
        copyLabel="Copiar URL del webhook"
      >
        <dl className="grid grid-cols-1 gap-x-3 gap-y-1.5 sm:grid-cols-[auto_minmax(0,1fr)] text-[13px] text-muted-foreground">
          <dt>Obligatorio</dt>
          <dd className="flex flex-wrap gap-1">
            <InlineCode>{RECEIVED_EVENT}</InlineCode>
          </dd>
          <dt>Estados de entrega</dt>
          <dd className="flex flex-wrap gap-1">
            {STATUS_EVENTS.map((event) => (
              <InlineCode key={event}>{event}</InlineCode>
            ))}
          </dd>
        </dl>
      </CopyRow>

      {webhookSecret ? (
        <SecretRow
          secret={webhookSecret}
          generate
          hint="Debe coincidir con la clave secreta del webhook en Kapso."
        />
      ) : (
        <RowSkeleton />
      )}

      {data ? (
        <KapsoPlanRow
          key={`kapso-plan-${data.currentVersions.config ?? "default"}`}
          settings={data}
        />
      ) : (
        <RowSkeleton />
      )}

      <HistorySyncRow
        ready={Boolean(data?.whatsappPhoneNumberId && apiKey?.set)}
      />

      <Guide defaultOpen={missing !== null && missing > 0}>
        <div className="flex flex-col gap-2 rounded-xl bg-primary/10 p-4 ring-1 ring-primary/25">
          <p className="text-[13px] font-medium">Requisitos previos</p>
          <ul className="flex flex-col gap-1.5 text-[13px] leading-relaxed text-muted-foreground">
            {CONDITIONS.map((condition) => (
              <li key={condition.title}>
                <span className="font-medium text-foreground">
                  {condition.title}
                </span>{" "}
                {condition.text}
              </li>
            ))}
          </ul>
        </div>
        <ol className="flex flex-col gap-4">
          <Step n={1} title="Crea el proyecto en Kapso">
            <p>
              Ingresa a{" "}
              <ExternalLink href="https://app.kapso.ai">
                app.kapso.ai
              </ExternalLink>{" "}
              y crea un proyecto dedicado para esta empresa. Para producción,
              usa el plan Pro (permite retención de 30 días).
            </p>
          </Step>
          <Step n={2} title="Conecta el número de WhatsApp">
            <p>
              Ve a <InlineCode>Connected numbers</InlineCode> →{" "}
              <InlineCode>Connect new number</InlineCode>. Selecciona{" "}
              <InlineCode>WhatsApp Business App</InlineCode> si el equipo usa la
              app, o <InlineCode>Bring your own SIM</InlineCode> si será solo
              para el asistente. En Meta, selecciona el portafolio de la
              empresa.
            </p>
            <p>
              No selecciones{" "}
              <InlineCode>
                Use a display name with a virtual number instead
              </InlineCode>
              .
            </p>
          </Step>
          <Step n={3} title="Copia el Phone number ID">
            <p>
              Cópialo desde el número conectado (solo dígitos) y pégalo arriba.
            </p>
          </Step>
          <Step n={4} title="Crea una clave de API">
            <p>
              Ve a <InlineCode>Integrations</InlineCode> →{" "}
              <InlineCode>API keys</InlineCode>, genera una clave y pégala en
              Clave de API de Kapso.
            </p>
          </Step>
          <Step n={5} title="Configura el webhook">
            <p>
              Crea un webhook tipo Kapso (v2) con la URL y los eventos de
              arriba. El buffering es opcional: LeadScope ya agrupa mensajes
              consecutivos.
            </p>
          </Step>
          <Step n={6} title="Configura la clave secreta">
            <p>
              Si Kapso genera una clave, pégala arriba. Si te pide una, haz clic
              en Configurar → Generar, cópiala en Kapso y guárdala aquí.
            </p>
          </Step>
          <Step n={7} title="Prueba la conexión">
            <p>
              Haz clic en Probar conexión para validar el número y el webhook.
              Luego envía un WhatsApp de prueba desde otro teléfono.
            </p>
          </Step>
        </ol>
      </Guide>
    </Panel>
  );
}
