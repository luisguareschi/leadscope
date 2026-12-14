import { randomUUID } from "node:crypto";
import type { TemplateBodyParameter } from "./templates.js";

/**
 * Outbound recipient on WhatsApp: a phone number (`to`, international digits without `+`) or a
 * Meta Business-Scoped User ID (`recipient`, e.g. `CO.1602439504987482`).
 */
export type WhatsAppRecipient =
  { to: string; recipient?: undefined } | { recipient: string; to?: undefined };

export type SendTextInput = WhatsAppRecipient & { body: string };

export type SendTemplateInput = WhatsAppRecipient & {
  name: string;
  language: string;
  /** Values for the body variables, in the template's order. Omitted when it has none. */
  bodyParameters?: TemplateBodyParameter[];
};

export type SendMediaInput = WhatsAppRecipient & {
  kind: "image" | "document";
  data: Buffer;
  mimeType: string;
  fileName: string;
  caption?: string;
};

/**
 * Outbound WhatsApp for one company. Kapso is the provider that ships; another one plugs in by
 * implementing this type and its own webhook route.
 */
export type Channel = {
  readonly kind: "kapso" | "fake";
  sendText(input: SendTextInput): Promise<{ waMessageId: string }>;
  sendTemplate(input: SendTemplateInput): Promise<{ waMessageId: string }>;
  sendMedia(input: SendMediaInput): Promise<{ waMessageId: string }>;
  /** Marks the lead's message as read and shows "typing…" while the reply is prepared. Best effort. */
  markReadWithTyping(waMessageId: string): Promise<void>;
};

export class ChannelError extends Error {
  constructor(
    message: string,
    /** Meta's numeric error code (e.g. 131047), or the provider's own string code. */
    readonly code?: number | string,
    readonly status?: number,
  ) {
    super(message);
  }
}

const TRANSIENT_WHATSAPP_ERROR_CODES = new Set<number | string>([
  131000,
  "131000",
]);
const TRANSIENT_WHATSAPP_HTTP_STATUSES = new Set([500, 502, 503]);

/**
 * True when WhatsApp or Kapso explicitly rejected a send with a retryable upstream error
 * (HTTP 500/502/503 or Meta #131000). Client timeouts and HTTP 504 Gateway Timeout return
 * false to avoid duplicating messages whose delivery status is unknown.
 */
export function isTransientWhatsAppError(error: unknown): boolean {
  if (!(error instanceof ChannelError)) return false;
  if (
    error.code !== undefined &&
    TRANSIENT_WHATSAPP_ERROR_CODES.has(error.code)
  ) {
    return true;
  }
  return (
    error.status !== undefined &&
    TRANSIENT_WHATSAPP_HTTP_STATUSES.has(error.status)
  );
}

/** Picks `to` (phone) when available, otherwise `recipient` (BSUID). */
export function whatsappRecipientFor(thread: {
  waId: string | null;
  bsuid?: string | null;
}): WhatsAppRecipient {
  if (thread.waId) return { to: thread.waId };
  if (thread.bsuid) return { recipient: thread.bsuid };
  throw new ChannelError(
    "La conversación no tiene teléfono ni identificador de WhatsApp para responder.",
    "missing_recipient",
  );
}

export type SentFakeMessage = {
  /** Phone `to` (or BSUID when sent by `recipient`). */
  to: string;
  /** Set when sent to a BSUID via `recipient`. */
  recipient?: string;
  kind: "text" | "template" | "image" | "document";
  body: string;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
  /** Template body values, when the template has variables. */
  parameters?: TemplateBodyParameter[];
  waMessageId: string;
  at: Date;
};

/** Records sends in memory. Used in development and tests when a company has no Kapso API key. */
export class FakeChannel implements Channel {
  readonly kind = "fake" as const;
  readonly sent: SentFakeMessage[] = [];

  async sendText(input: SendTextInput) {
    const waMessageId = `wamid.fake.${randomUUID()}`;
    this.sent.push({
      to: input.to ?? input.recipient,
      ...(input.recipient ? { recipient: input.recipient } : {}),
      kind: "text",
      body: input.body,
      waMessageId,
      at: new Date(),
    });
    return { waMessageId };
  }

  async sendTemplate(input: SendTemplateInput) {
    const waMessageId = `wamid.fake.${randomUUID()}`;
    this.sent.push({
      to: input.to ?? input.recipient,
      ...(input.recipient ? { recipient: input.recipient } : {}),
      kind: "template",
      body: input.name,
      ...(input.bodyParameters ? { parameters: input.bodyParameters } : {}),
      waMessageId,
      at: new Date(),
    });
    return { waMessageId };
  }

  async sendMedia(input: SendMediaInput) {
    const waMessageId = `wamid.fake.${randomUUID()}`;
    this.sent.push({
      to: input.to ?? input.recipient,
      ...(input.recipient ? { recipient: input.recipient } : {}),
      kind: input.kind,
      body: input.caption ?? "",
      fileName: input.fileName,
      mimeType: input.mimeType,
      sizeBytes: input.data.length,
      waMessageId,
      at: new Date(),
    });
    return { waMessageId };
  }

  async markReadWithTyping() {}
}
