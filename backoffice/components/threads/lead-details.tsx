"use client";

import { useState, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import {
  CheckIcon,
  CircleAlertIcon,
  ExternalLinkIcon,
  HandIcon,
  PencilIcon,
  RefreshCwIcon,
  SparklesIcon,
} from "lucide-react";
import { cn } from "cn";
import { Panel, StatusPill, type Tone } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ApiError } from "@/lib/api";
import { formatDateTime, formatPhone, formatUsername } from "@/lib/format";
import { useUpdateThreadLead } from "@/lib/queries";
import { parseSummaryBullets } from "@/lib/summary";
import { needsHumanReasonLabel } from "@/lib/thread-status";
import type {
  CrmStatus,
  LeadField,
  Thread,
  ThreadNote,
  UpdateThreadLeadInput,
} from "@/lib/types";
import { FollowUpGroup } from "./follow-up-group";
import { BotBadge } from "./status-badge";
import { ThreadNotes } from "./thread-note";
import { useThreadActionWithToast } from "./use-thread-action";

export function Group({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-[13px] font-semibold">{title}</h4>
        {aside}
      </div>
      <div className="flex flex-col gap-3">{children}</div>
    </div>
  );
}

export function Detail({
  label,
  value,
  answered,
  tag,
}: {
  label: string;
  value: ReactNode;
  /** Shows whether an item to collect is in. */
  answered?: boolean;
  tag?: string;
}) {
  const empty = value === null || value === undefined || value === "";
  return (
    <div className="flex gap-2.5">
      {answered !== undefined ? (
        <span
          className={cn(
            "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
            answered
              ? "border-transparent bg-[#00a87e]/15 text-[#00785a] dark:text-[#4fd8b0]"
              : "border-dashed",
          )}
        >
          {answered ? <CheckIcon className="size-2.5" /> : null}
        </span>
      ) : null}
      <dl className="flex min-w-0 flex-col gap-0.5">
        <dt className="flex flex-wrap items-baseline gap-x-1.5 text-[13px] text-muted-foreground">
          {label}
          {tag ? (
            <span className="text-[11px] text-muted-foreground/70">{tag}</span>
          ) : null}
        </dt>
        <dd className="text-sm wrap-break-word">
          {empty ? <span className="text-muted-foreground/70">—</span> : value}
        </dd>
      </dl>
    </div>
  );
}

function EditButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="-mr-2 text-muted-foreground"
      onClick={onClick}
    >
      <PencilIcon />
      Editar
    </Button>
  );
}

/** One labeled input of an edit form in the Lead panel. */
function EditField({
  id,
  label,
  tag,
  invalid,
  ...input
}: React.ComponentProps<typeof Input> & {
  id: string;
  label: string;
  tag?: string;
  invalid?: boolean;
}) {
  return (
    <Field className="gap-1.5" data-invalid={invalid ? true : undefined}>
      <FieldLabel
        htmlFor={id}
        className="flex-wrap items-baseline gap-x-1.5 gap-y-0 text-[13px] font-normal text-muted-foreground"
      >
        {label}
        {tag ? (
          <span className="text-[11px] text-muted-foreground/70">{tag}</span>
        ) : null}
      </FieldLabel>
      <Input id={id} aria-invalid={invalid ? true : undefined} {...input} />
    </Field>
  );
}

/** Mirrors the backend's field limits in update-thread-lead.controller.ts. */
const MAX_NAME_CHARS = 160;
const MAX_EMAIL_CHARS = 254;
const MAX_CALL_TIME_CHARS = 200;
const MAX_COLLECTED_CHARS = 500;

/** Escape cancels, Guardar saves only what changed. */
function EditForm({
  saving,
  error,
  onSubmit,
  onCancel,
  children,
}: {
  saving: boolean;
  error: string | null;
  onSubmit: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.nativeEvent.isComposing || saving || event.key !== "Escape")
      return;
    event.preventDefault();
    onCancel();
  };
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onKeyDown={onKeyDown}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
      {error ? <FieldError>{error}</FieldError> : null}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={saving}
          onClick={onCancel}
        >
          Cancelar
        </Button>
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? <Spinner /> : null}
          Guardar
        </Button>
      </div>
    </form>
  );
}

function itemTag(field: LeadField): string | undefined {
  if (field.required === null) return "ya no se pide";
  return field.required ? undefined : "opcional";
}

type LeadDataDraft = { collected: Record<string, string>; callTime: string };

/** Only the values a person changed, so a turn the assistant wrote meanwhile is kept. */
function leadDataChanges(
  initial: LeadDataDraft,
  values: LeadDataDraft,
): UpdateThreadLeadInput {
  const collected: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(values.collected)) {
    const next = value.trim();
    if (next !== (initial.collected[key] ?? "")) collected[key] = next || null;
  }
  const callTime = values.callTime.trim();
  return {
    ...(Object.keys(collected).length > 0 ? { collected } : {}),
    ...(callTime !== initial.callTime ? { callTime: callTime || null } : {}),
  };
}

function LeadDataGroup({
  thread,
  fields,
}: {
  thread: Thread;
  fields: LeadField[];
}) {
  const update = useUpdateThreadLead(thread.id);
  const [form, setForm] = useState<{
    initial: LeadDataDraft;
    values: LeadDataDraft;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const required = fields.filter((field) => field.required);
  const requiredIn = required.filter((field) => field.value).length;

  const startEditing = () => {
    const initial = {
      collected: Object.fromEntries(
        fields.map((field) => [field.key, field.value ?? ""]),
      ),
      callTime: thread.callTime ?? "",
    };
    setError(null);
    setForm({ initial, values: initial });
  };

  const cancelEditing = () => {
    setError(null);
    setForm(null);
  };

  const save = () => {
    if (!form) return;
    const input = leadDataChanges(form.initial, form.values);
    if (Object.keys(input).length === 0) {
      cancelEditing();
      return;
    }
    update.mutate(input, {
      onSuccess: () => {
        cancelEditing();
        toast.success("Datos del lead actualizados.");
      },
      onError: (failure) => {
        setError(failure.message);
        toast.error(failure.message);
      },
    });
  };

  const setValues = (values: LeadDataDraft) => {
    setError(null);
    setForm((current) => (current ? { ...current, values } : current));
  };

  return (
    <Group
      title="Datos del lead"
      aside={
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground tabular-nums">
            {requiredIn} de {required.length} necesarios
          </span>
          {form ? null : <EditButton onClick={startEditing} />}
        </div>
      }
    >
      {form ? (
        <EditForm
          saving={update.isPending}
          error={error}
          onSubmit={save}
          onCancel={cancelEditing}
        >
          {fields.map((field, index) => (
            <EditField
              key={field.key}
              id={`lead-item-${field.key}`}
              label={field.name}
              tag={itemTag(field)}
              autoFocus={index === 0}
              maxLength={MAX_COLLECTED_CHARS}
              disabled={update.isPending}
              value={form.values.collected[field.key] ?? ""}
              onChange={(event) =>
                setValues({
                  ...form.values,
                  collected: {
                    ...form.values.collected,
                    [field.key]: event.target.value,
                  },
                })
              }
            />
          ))}
          <EditField
            id="lead-call-time"
            label="Contacto preferido"
            autoFocus={fields.length === 0}
            maxLength={MAX_CALL_TIME_CHARS}
            disabled={update.isPending}
            placeholder="Ej.: mañana a las 10, por WhatsApp"
            value={form.values.callTime}
            onChange={(event) =>
              setValues({ ...form.values, callTime: event.target.value })
            }
          />
        </EditForm>
      ) : (
        <>
          {fields.map((field) => (
            <Detail
              key={field.key}
              label={field.name}
              value={field.value}
              answered={
                field.required === null ? undefined : Boolean(field.value)
              }
              tag={itemTag(field)}
            />
          ))}
          <Detail label="Contacto preferido" value={thread.callTime} />
        </>
      )}
    </Group>
  );
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type ContactDraft = { name: string; email: string };

function ContactGroup({ thread }: { thread: Thread }) {
  const update = useUpdateThreadLead(thread.id);
  const [form, setForm] = useState<{
    initial: ContactDraft;
    values: ContactDraft;
  } | null>(null);
  const [error, setError] = useState<{
    message: string;
    name?: boolean;
    email?: boolean;
  } | null>(null);

  const startEditing = () => {
    const initial = { name: thread.name ?? "", email: thread.email ?? "" };
    setError(null);
    setForm({ initial, values: initial });
  };

  const cancelEditing = () => {
    setError(null);
    setForm(null);
  };

  const save = () => {
    if (!form) return;
    const name = form.values.name.trim();
    const email = form.values.email.trim();
    if (email && !EMAIL_PATTERN.test(email)) {
      setError({
        message: "Escribe un correo electrónico válido.",
        email: true,
      });
      return;
    }
    const input: UpdateThreadLeadInput = {
      ...(name !== form.initial.name ? { name: name || null } : {}),
      ...(email !== form.initial.email ? { email: email || null } : {}),
    };
    if (Object.keys(input).length === 0) {
      cancelEditing();
      return;
    }
    update.mutate(input, {
      onSuccess: () => {
        cancelEditing();
        toast.success("Contacto actualizado.");
      },
      onError: (failure) => {
        setError({
          message: failure.message,
          name: failure instanceof ApiError && Boolean(failure.fields?.name),
          email: failure instanceof ApiError && Boolean(failure.fields?.email),
        });
        toast.error(failure.message);
      },
    });
  };

  const setValues = (values: ContactDraft) => {
    setError(null);
    setForm((current) => (current ? { ...current, values } : current));
  };

  const whatsappRows = (
    <>
      <Detail
        label="Teléfono"
        value={thread.phone ? formatPhone(thread.phone) : "No compartido"}
      />
      {thread.username ? (
        <Detail
          label="Usuario de WhatsApp"
          value={formatUsername(thread.username)}
        />
      ) : null}
      {!thread.phone && thread.bsuid ? (
        <Detail label="ID de WhatsApp (BSUID)" value={thread.bsuid} />
      ) : null}
    </>
  );

  return (
    <Group
      title="Contacto"
      aside={form ? null : <EditButton onClick={startEditing} />}
    >
      {form ? (
        <>
          <EditForm
            saving={update.isPending}
            error={error?.message ?? null}
            onSubmit={save}
            onCancel={cancelEditing}
          >
            <EditField
              id="lead-name"
              label="Nombre"
              autoFocus
              autoComplete="off"
              maxLength={MAX_NAME_CHARS}
              disabled={update.isPending}
              invalid={error?.name}
              value={form.values.name}
              onChange={(event) =>
                setValues({ ...form.values, name: event.target.value })
              }
            />
            <EditField
              id="lead-email"
              label="Correo electrónico"
              type="email"
              autoComplete="off"
              maxLength={MAX_EMAIL_CHARS}
              disabled={update.isPending}
              placeholder="nombre@empresa.com"
              invalid={error?.email}
              value={form.values.email}
              onChange={(event) =>
                setValues({ ...form.values, email: event.target.value })
              }
            />
          </EditForm>
          {whatsappRows}
        </>
      ) : (
        <>
          <Detail label="Nombre" value={thread.name} />
          {whatsappRows}
          <Detail label="Correo electrónico" value={thread.email} />
        </>
      )}
      <Detail
        label="Origen"
        value={thread.source === "form" ? "Formulario" : "WhatsApp"}
      />
      <Detail
        label="Primer contacto"
        value={formatDateTime(thread.createdAt)}
      />
    </Group>
  );
}

const CRM_TONE: Record<CrmStatus, Tone> = {
  synced: "ok",
  pending: "pending",
  failed: "error",
  none: "muted",
};

const CRM_SHORT: Record<CrmStatus, string> = {
  synced: "Guardado",
  pending: "Guardando",
  failed: "Falló",
  none: "Sin guardar",
};

/** Something the operator has to act on, with the one action that fixes it. */
function AttentionBlock({
  tone,
  icon,
  text,
  detail,
  action,
}: {
  tone: "warning" | "error";
  icon: ReactNode;
  text: ReactNode;
  detail: ReactNode;
  action: ReactNode;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col gap-3 rounded-xl p-3.5 ring-1",
        tone === "warning"
          ? "bg-primary/10 ring-primary/25 **:data-[slot=attention-icon]:text-primary"
          : "bg-destructive/8 ring-destructive/25 **:data-[slot=attention-icon]:text-destructive",
      )}
    >
      <div className="flex gap-2">
        <span
          data-slot="attention-icon"
          className="mt-0.5 shrink-0 [&_svg]:size-4"
        >
          {icon}
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-[13px] leading-relaxed wrap-break-word">{text}</p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {detail}
          </p>
        </div>
      </div>
      {action}
    </div>
  );
}

/** Only when the assistant is not answering: stopped for a person, or paused by an advisor. */
function AssistantGroup({ thread }: { thread: Thread }) {
  const { run, pending } = useThreadActionWithToast(thread.id);

  if (thread.needsHuman) {
    return (
      <Group title="Asistente" aside={<BotBadge activity="needs_human" />}>
        <AttentionBlock
          tone="warning"
          icon={<HandIcon />}
          text={needsHumanReasonLabel(thread.needsHumanReason)}
          detail="Responde desde aquí o desde tu WhatsApp. Al terminar, marca la conversación como atendida."
          action={
            <Button
              size="sm"
              variant="outline"
              className="w-full"
              onClick={() => run("clear-needs-human")}
              disabled={pending !== null}
            >
              {pending === "clear-needs-human" ? <Spinner /> : <CheckIcon />}
              Marcar como atendida
            </Button>
          }
        />
      </Group>
    );
  }

  if (thread.paused) {
    return (
      <Group title="Asistente" aside={<BotBadge activity="paused" />}>
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          El asistente está pausado. Los mensajes nuevos se guardan sin
          respuesta automática.
        </p>
      </Group>
    );
  }

  return null;
}

function HubSpotGroup({
  thread,
  crm,
}: {
  thread: Thread;
  crm: NonNullable<Thread["crm"]>;
}) {
  const { run, pending } = useThreadActionWithToast(thread.id);

  return (
    <Group
      title="HubSpot"
      aside={
        <StatusPill tone={CRM_TONE[crm.status]}>
          {CRM_SHORT[crm.status]}
        </StatusPill>
      }
    >
      {crm.status === "failed" ? (
        <AttentionBlock
          tone="error"
          icon={<CircleAlertIcon />}
          text={crm.lastError ?? "Error desconocido."}
          detail={
            crm.retriesExhausted
              ? "Se agotaron los reintentos automáticos."
              : "Se reintentará automáticamente en unos minutos."
          }
          action={
            <Button
              size="sm"
              variant="outline"
              className="w-full"
              onClick={() => run("crm-sync")}
              disabled={pending !== null}
            >
              {pending === "crm-sync" ? <Spinner /> : <RefreshCwIcon />}
              Reintentar
            </Button>
          }
        />
      ) : (
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          {crm.status === "synced"
            ? `Contacto y conversación guardados el ${formatDateTime(crm.syncedAt)}.`
            : crm.status === "pending"
              ? "Guardando el contacto y la conversación…"
              : "Se sincroniza automáticamente al recibir mensajes y actualizar datos del lead."}
        </p>
      )}
      {crm.url ? (
        <Button
          size="sm"
          variant="outline"
          className="w-full"
          render={<a href={crm.url} target="_blank" rel="noreferrer" />}
          nativeButton={false}
        >
          <ExternalLinkIcon />
          Abrir en HubSpot
        </Button>
      ) : null}
    </Group>
  );
}

/** The assistant's bullets, rewritten every turn. */
function SummaryGroup({ summary }: { summary: string | null }) {
  const bullets = parseSummaryBullets(summary);
  return (
    <Group
      title="Resumen"
      aside={
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <SparklesIcon className="size-3" />
          Del asistente
        </span>
      }
    >
      {bullets.length > 0 ? (
        <ul className="flex list-disc flex-col gap-1.5 pl-4 text-sm leading-relaxed marker:text-muted-foreground/60">
          {bullets.map((bullet, index) => (
            <li key={index} className="wrap-break-word">
              {bullet}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          Se genera con la primera respuesta del asistente.
        </p>
      )}
    </Group>
  );
}

export function LeadDetails({
  thread,
  fields,
  notes,
  className,
  headerClassName = "max-lg:hidden",
  headerActions,
}: {
  thread: Thread;
  /** The company's items with the lead's values, from the thread view. */
  fields: LeadField[];
  /** The team's internal notes, oldest first (as the API returns them). */
  notes: ThreadNote[];
  className?: string;
  headerClassName?: string;
  headerActions?: ReactNode;
}) {
  // What needs action goes first; a HubSpot that is fine is reference, at the end.
  // HubSpot off for the company: no status, no link.
  const { crm } = thread;
  const crmFailed = crm?.status === "failed";

  return (
    // Below lg the thread view's Lead tab already names this panel.
    <Panel
      title="Lead"
      actions={headerActions}
      className={cn("flex min-h-0 flex-col", className)}
      headerClassName={headerClassName}
    >
      <div className="min-h-0 flex-1 divide-y overflow-y-auto">
        <AssistantGroup thread={thread} />
        <FollowUpGroup thread={thread} />
        {crm && crmFailed ? <HubSpotGroup thread={thread} crm={crm} /> : null}
        <SummaryGroup summary={thread.summary} />
        <Group
          title="Notas internas"
          aside={
            notes.length > 0 ? (
              <span className="text-xs text-muted-foreground tabular-nums">
                {notes.length}
              </span>
            ) : null
          }
        >
          <ThreadNotes key={thread.id} threadId={thread.id} notes={notes} />
        </Group>
        {/* A new thread starts with its editors closed. */}
        <LeadDataGroup
          key={`data-${thread.id}`}
          thread={thread}
          fields={fields}
        />
        <ContactGroup key={`contact-${thread.id}`} thread={thread} />
        {crm && !crmFailed ? <HubSpotGroup thread={thread} crm={crm} /> : null}
      </div>
    </Panel>
  );
}
