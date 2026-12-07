import type { CompanyConfig } from "../companies/company-config.js";
import { stageLabel } from "../engine/stages.js";
import { normalizeSummary } from "../engine/summary.js";
import { collectedOf } from "../engine/turn.js";
import type { LeadStage, ThreadState } from "../engine/types.js";
import { senderLabel } from "../lib/operator-name.js";

export type SummaryThread = {
  phone: string | null;
  bsuid?: string | null;
  username?: string | null;
  name: string | null;
  email: string | null;
  state: ThreadState;
  stage: LeadStage;
  collected: unknown;
  summary: string | null;
  callTime: string | null;
  needsHuman: boolean;
  needsHumanReason: string | null;
  stageChangedAt?: Date | null;
  /** Set when a person picked the stage in the panel. */
  stageChangedByEmail?: string | null;
};

/**
 * The company's items in config order, then anything stored under a key the config no longer has
 * (an item removed after the lead answered it), labeled by its key.
 */
export function collectedRows(
  collected: unknown,
  config: Pick<CompanyConfig, "collect">,
): Array<{
  key: string;
  name: string;
  required: boolean | null;
  value: string | null;
}> {
  const values = collectedOf(collected);
  const known = new Set(config.collect.map((item) => item.key));
  return [
    ...config.collect.map((item) => ({
      key: item.key,
      name: item.name,
      required: item.required,
      value: values[item.key] ?? null,
    })),
    ...Object.entries(values)
      .filter(([key]) => !known.has(key))
      .map(([key, value]) => ({ key, name: key, required: null, value })),
  ];
}

export type SummaryMessage = {
  direction: "inbound" | "outbound";
  type: string;
  body: string;
  sentAt: Date;
  /** Set when a person wrote it in the panel. */
  sentByEmail?: string | null;
  sentBySupport?: boolean;
  /** Imported from Kapso history: an outbound one was written outside the panel. */
  imported?: boolean;
  /** A person wrote it from the company's WhatsApp Business App. */
  sentFromWhatsappApp?: boolean;
  mediaFileName?: string | null;
};

/**
 * Where the lead is now, derived strictly from `needsHuman` and `thread.stage` (so Estado and
 * Etapa never contradict each other in HubSpot).
 */
function statusOf(thread: SummaryThread, config: CompanyConfig): string {
  if (thread.needsHuman) return "Requiere atención de un asesor";
  switch (thread.stage) {
    case "to_contact":
      return "Derivado a asesor";
    case "contacted":
      return "Contactado por un asesor";
    case "not_interested":
      return "Cerrado, sin interés";
    case "disqualified":
      return "Descalificado";
    case "no_response":
      return "Sin respuesta";
    case "qualifying":
      return "En conversación con el asistente";
    default:
      return stageLabel(config.stages, thread.stage);
  }
}

function stamp(
  date: Date,
  config: CompanyConfig,
  style: "full" | "short",
): string {
  const options: Intl.DateTimeFormatOptions =
    style === "full"
      ? { timeZone: config.timezone, dateStyle: "short", timeStyle: "short" }
      : {
          timeZone: config.timezone,
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        };
  try {
    return new Intl.DateTimeFormat(config.language, options).format(date);
  } catch {
    return date.toISOString();
  }
}

function transcriptLine(
  message: SummaryMessage,
  config: CompanyConfig,
): string {
  const who =
    message.direction === "inbound"
      ? "Lead"
      : message.sentByEmail
        ? `Asesor ${senderLabel({ sentByEmail: message.sentByEmail, sentBySupport: message.sentBySupport ?? false })}`
        : message.sentFromWhatsappApp
          ? "Asesor (WhatsApp Business)"
          : message.imported
            ? "Empresa (historial)"
            : "Asistente";
  const body =
    message.type === "text"
      ? message.body
      : `[${message.type}${message.mediaFileName ? `: ${message.mediaFileName}` : ""}]${message.body ? ` ${message.body}` : ""}`;
  return `[${stamp(message.sentAt, config, "short")}] ${who}: ${body}`;
}

/**
 * The long text written to the CRM contact, in one property: status and contact, the model's
 * summary, the collected fields, then the full conversation.
 */
export function buildCrmSummary(input: {
  thread: SummaryThread;
  messages: SummaryMessage[];
  config: CompanyConfig;
  now: Date;
}): string {
  const { thread, config } = input;
  const header = [
    `Resumen del asistente de WhatsApp (actualizado ${stamp(input.now, config, "full")})`,
    `Estado: ${statusOf(thread, config)}`,
    `Etapa: ${stageLabel(config.stages, thread.stage)}${
      thread.stageChangedByEmail && thread.stageChangedAt
        ? ` (la eligió ${thread.stageChangedByEmail} el ${stamp(thread.stageChangedAt, config, "full")})`
        : ""
    }`,
    thread.phone
      ? `Teléfono: ${thread.phone}`
      : "Teléfono: No compartido (usuario de WhatsApp)",
    thread.username
      ? `Usuario de WhatsApp: @${thread.username.replace(/^@+/, "")}`
      : null,
    !thread.phone && thread.bsuid
      ? `ID de WhatsApp (BSUID): ${thread.bsuid}`
      : null,
    `Nombre en WhatsApp: ${thread.name ?? "—"}`,
    thread.email ? `Email: ${thread.email}` : null,
    `Contacto preferido: ${thread.callTime ?? "—"}`,
    thread.needsHuman && thread.needsHumanReason
      ? `Motivo: ${thread.needsHumanReason}`
      : null,
  ].filter((line): line is string => line !== null);
  const fields = collectedRows(thread.collected, config).map(
    (row) => `${row.name}: ${row.value ?? "—"}`,
  );
  const transcript = input.messages.map((message) =>
    transcriptLine(message, config),
  );
  return [
    ...header,
    "",
    "Resumen:",
    normalizeSummary(thread.summary) ?? "—",
    "",
    "Datos del lead:",
    ...fields,
    "",
    "Conversación:",
    ...transcript,
  ].join("\n");
}
