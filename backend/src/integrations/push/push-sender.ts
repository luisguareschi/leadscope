import { sendNotification, WebPushError } from "web-push";
import type { Env } from "../../config/env.js";

export type PushPayload = {
  title: string;
  body: string;
  tag: string;
  url: string;
};

export type PushSubscriptionTarget = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type PushSendOutcome =
  | { status: "sent" }
  | { status: "gone"; statusCode: number }
  | { status: "failed"; statusCode?: number; error: string };

export type PushSender = {
  readonly enabled: boolean;
  readonly publicKey: string | null;
  send(
    target: PushSubscriptionTarget,
    payload: PushPayload,
  ): Promise<PushSendOutcome>;
};

const DEFAULT_VAPID_SUBJECT = "mailto:soporte@leadscope.app";
const PUSH_TTL_SECONDS = 24 * 60 * 60;
const PUSH_TIMEOUT_MS = 10_000;

export function createDisabledPushSender(): PushSender {
  return {
    enabled: false,
    publicKey: null,
    async send() {
      return { status: "failed", error: "web_push_not_configured" };
    },
  };
}

export function createWebPushSender(env: Env): PushSender {
  const publicKey = env.VAPID_PUBLIC_KEY;
  const privateKey = env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return createDisabledPushSender();
  const subject = env.VAPID_SUBJECT ?? DEFAULT_VAPID_SUBJECT;
  const vapidDetails = { subject, publicKey, privateKey };

  return {
    enabled: true,
    publicKey,
    async send(target, payload) {
      try {
        await sendNotification(
          {
            endpoint: target.endpoint,
            keys: { p256dh: target.p256dh, auth: target.auth },
          },
          JSON.stringify(payload),
          {
            TTL: PUSH_TTL_SECONDS,
            timeout: PUSH_TIMEOUT_MS,
            urgency: "high",
            vapidDetails,
          },
        );
        return { status: "sent" };
      } catch (error) {
        if (error instanceof WebPushError) {
          if (error.statusCode === 404 || error.statusCode === 410) {
            return { status: "gone", statusCode: error.statusCode };
          }
          return {
            status: "failed",
            statusCode: error.statusCode,
            error: error.body || error.message,
          };
        }
        return {
          status: "failed",
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };
}
