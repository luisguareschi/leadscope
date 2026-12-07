import type { Express } from "express";
import request from "supertest";
import { signKapsoWebhook } from "../../src/integrations/whatsapp/kapso/kapso-signature.js";
import { TEST_KAPSO_WEBHOOK_SECRET } from "./test-env.js";

let counter = 0;

/** A `whatsapp.message.received` body as Kapso documents it (v2, unbuffered). */
export function kapsoMessageReceived(options: {
  phoneNumberId: string;
  text?: string;
  from?: string;
  name?: string;
  id?: string;
  message?: Record<string, unknown>;
}) {
  counter += 1;
  const from = options.from ?? "59899111222";
  return {
    message: {
      id: options.id ?? `wamid.kapso.${Date.now()}.${counter}`,
      timestamp: String(Math.floor(Date.now() / 1000)),
      type: "text",
      from,
      text: { body: options.text ?? "Hola" },
      kapso: {
        direction: "inbound",
        status: "received",
        processing_status: "pending",
        origin: "cloud_api",
        has_media: false,
        content: options.text ?? "Hola",
      },
      ...options.message,
    },
    conversation: {
      id: `conv_${from}`,
      contact_name: options.name ?? "Ana",
      phone_number: from,
      status: "active",
      phone_number_id: options.phoneNumberId,
    },
    is_new_conversation: false,
    phone_number_id: options.phoneNumberId,
  };
}

/**
 * What Kapso sends (as `whatsapp.message.sent`, or as an outbound `whatsapp.message.received`)
 * when someone writes to a lead from the WhatsApp Business App on the same number (Coexistence).
 */
export function kapsoBusinessAppMessage(options: {
  phoneNumberId: string;
  text?: string;
  to?: string;
  id?: string;
  sentAt?: Date;
  message?: Record<string, unknown>;
  conversation?: Record<string, unknown>;
}) {
  counter += 1;
  const to = options.to ?? "59899111222";
  const text = options.text ?? "Hola, soy Vicky de Altamira.";
  return {
    message: {
      id: options.id ?? `wamid.app.${Date.now()}.${counter}`,
      timestamp: String(
        Math.floor((options.sentAt ?? new Date()).getTime() / 1000),
      ),
      type: "text",
      // The business number: never the lead on an outbound message.
      from: "59829001234",
      to,
      text: { body: text },
      kapso: {
        direction: "outbound",
        status: "sent",
        origin: "business_app",
        has_media: false,
        content: text,
      },
      ...options.message,
    },
    conversation: {
      id: `conv_${to}`,
      contact_name: "Ana",
      phone_number: to,
      status: "active",
      phone_number_id: options.phoneNumberId,
      ...options.conversation,
    },
    is_new_conversation: false,
    phone_number_id: options.phoneNumberId,
  };
}

/** A `whatsapp.message.<status>` body for one of our outbound messages. */
export function kapsoStatus(options: {
  phoneNumberId: string;
  waMessageId: string;
  status: string;
}) {
  return {
    message: {
      id: options.waMessageId,
      timestamp: String(Math.floor(Date.now() / 1000)),
      type: "text",
      to: "59899111222",
      kapso: {
        direction: "outbound",
        status: options.status,
        origin: "cloud_api",
      },
    },
    conversation: {
      id: "conv_59899111222",
      phone_number: "59899111222",
      phone_number_id: options.phoneNumberId,
    },
    phone_number_id: options.phoneNumberId,
  };
}

export function postKapsoWebhook(
  app: Express,
  companySlug: string,
  payload: unknown,
  options: {
    event?: string;
    secret?: string;
    signature?: string;
  } = {},
) {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  const signature =
    options.signature ??
    signKapsoWebhook(body, options.secret ?? TEST_KAPSO_WEBHOOK_SECRET);
  return request(app)
    .post(`/webhooks/kapso/${companySlug}`)
    .set({
      "Content-Type": "application/json",
      "X-Webhook-Event": options.event ?? "whatsapp.message.received",
      "X-Webhook-Signature": signature,
      "X-Idempotency-Key": `idem-${Date.now()}-${(counter += 1)}`,
      "X-Webhook-Payload-Version": "v2",
    })
    .send(body);
}
