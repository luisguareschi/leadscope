import { z } from "zod";
import type { InboundMessage, StatusUpdate } from "../messages.js";
import {
  cleanText,
  cleanUsername,
  digitsOf,
  IGNORED_TYPES,
  kapsoMessageContent,
  kapsoMessageSchema,
} from "./kapso-message.js";

/**
 * Kapso v2 webhooks (https://docs.kapso.ai/docs/platform/webhooks/message-events). The event name
 * comes in `X-Webhook-Event`. With buffering on, the body is a batch envelope
 * `{ type, batch: true, data: [...] }` whose items have the unbuffered shape
 * (https://docs.kapso.ai/docs/platform/webhooks/advanced#batched-webhook-format).
 */
export const KAPSO_EVENT_HEADER = "x-webhook-event";
export const MESSAGE_RECEIVED = "whatsapp.message.received";
export const STATUS_EVENTS: Record<string, string> = {
  "whatsapp.message.sent": "sent",
  "whatsapp.message.delivered": "delivered",
  "whatsapp.message.read": "read",
  "whatsapp.message.failed": "failed",
};

const eventSchema = z
  .object({
    message: z.unknown().optional(),
    conversation: z
      .object({
        contact_name: z.string().nullish(),
        phone_number: z.string().nullish(),
        phone_number_id: z.string().nullish(),
        business_scoped_user_id: z.string().nullish(),
        parent_business_scoped_user_id: z.string().nullish(),
        username: z.string().nullish(),
      })
      .loose()
      .optional(),
    phone_number_id: z.string().nullish(),
  })
  .loose();

const batchSchema = z
  .object({
    type: z.string().optional(),
    batch: z.literal(true),
    data: z.array(z.unknown()),
  })
  .loose();

/** Backfilled history and messages another app on a shared number handles are not the bot's to answer. */
const IGNORED_ORIGINS = new Set(["history_sync", "other_app"]);

export type ParsedKapsoWebhook = {
  messages: InboundMessage[];
  statuses: StatusUpdate[];
  /** Inbound messages carrying neither a phone number nor a business-scoped user id. */
  withoutSender: number;
};

export function parseKapsoWebhook(
  eventHeader: string | undefined,
  payload: unknown,
): ParsedKapsoWebhook {
  const result: ParsedKapsoWebhook = {
    messages: [],
    statuses: [],
    withoutSender: 0,
  };
  const batch = batchSchema.safeParse(payload);
  const items = batch.success ? batch.data.data : [payload];
  const event = eventHeader || (batch.success ? batch.data.type : undefined);
  const statusFromEvent = event ? STATUS_EVENTS[event] : undefined;
  if (event !== MESSAGE_RECEIVED && !statusFromEvent) return result;

  for (const item of items) {
    const parsed = eventSchema.safeParse(item);
    if (!parsed.success) continue;
    const message = kapsoMessageSchema.safeParse(parsed.data.message);
    if (!message.success) continue;
    const { conversation } = parsed.data;
    const kapso = message.data.kapso;
    const phoneNumberId =
      parsed.data.phone_number_id ??
      conversation?.phone_number_id ??
      kapso?.phone_number_id;
    if (!phoneNumberId) continue;

    if (statusFromEvent) {
      result.statuses.push({
        phoneNumberId,
        waMessageId: message.data.id,
        status: statusFromEvent,
      });
      continue;
    }

    if (kapso?.direction && kapso.direction !== "inbound") continue;
    if (kapso?.passive) continue;
    if (kapso?.origin && IGNORED_ORIGINS.has(kapso.origin)) continue;
    if (IGNORED_TYPES.has(message.data.type)) continue;
    const from =
      digitsOf(message.data.from) ||
      digitsOf(kapso?.phone_number) ||
      digitsOf(conversation?.phone_number) ||
      null;
    const bsuid =
      cleanText(message.data.from_user_id) ??
      cleanText(kapso?.business_scoped_user_id) ??
      cleanText(conversation?.business_scoped_user_id) ??
      cleanText(message.data.from_parent_user_id) ??
      cleanText(kapso?.parent_business_scoped_user_id) ??
      cleanText(conversation?.parent_business_scoped_user_id);
    const username =
      cleanUsername(conversation?.username) ?? cleanUsername(kapso?.username);
    if (!from && !bsuid) {
      result.withoutSender += 1;
      continue;
    }
    const { type, body, mediaUrl, mediaId, mediaMimeType, mediaFileName } =
      kapsoMessageContent(message.data);
    const seconds = Number(message.data.timestamp);
    result.messages.push({
      phoneNumberId,
      waMessageId: message.data.id,
      from,
      ...(bsuid ? { bsuid } : {}),
      ...(username ? { username } : {}),
      profileName: conversation?.contact_name || null,
      type,
      body: body.trim(),
      ...(mediaUrl ? { mediaUrl } : {}),
      ...(mediaId ? { mediaId } : {}),
      ...(mediaMimeType ? { mediaMimeType } : {}),
      ...(mediaFileName ? { mediaFileName } : {}),
      sentAt:
        Number.isFinite(seconds) && seconds > 0
          ? new Date(seconds * 1000)
          : new Date(),
    });
  }
  return result;
}
