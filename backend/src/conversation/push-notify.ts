import type { AppContext } from "../context.js";
import {
  parsePushPreferences,
  type PushPreferences,
} from "../integrations/push/push-preferences.js";
import type {
  PushPayload,
  PushSubscriptionTarget,
} from "../integrations/push/push-sender.js";
import type { PushEvent } from "./push-queue.js";

const MAX_BODY_CHARS = 160;

function truncate(text: string, max = MAX_BODY_CHARS): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

function firstSummaryLine(summary: string | null): string | null {
  if (!summary) return null;
  for (const raw of summary.split(/\r?\n/)) {
    const cleaned = raw.replace(/^\s*[-•*]\s*/, "").trim();
    if (cleaned) return truncate(cleaned);
  }
  return null;
}

export function leadLabelOf(lead: {
  name?: string | null;
  username?: string | null;
  phone?: string | null;
}): string {
  const name = lead.name?.trim();
  if (name) return name;
  const username = lead.username?.trim().replace(/^@+/, "");
  if (username) return `@${username}`;
  const phone = lead.phone?.trim();
  if (phone) return phone;
  return "Lead";
}

export function formatPushNotification(
  event: PushEvent,
  companyName: string,
): PushPayload {
  const url = `/threads/${encodeURIComponent(event.threadId)}?company=${encodeURIComponent(event.companyId)}`;
  const tag = `thread-${event.threadId}`;

  switch (event.kind) {
    case "needs_human": {
      const reason = event.reason ?? "";
      let body: string;
      if (
        reason.startsWith("send_failed:") ||
        reason === "channel_unavailable"
      ) {
        body = `No se pudo enviar la respuesta en ${companyName}.`;
      } else if (
        reason.startsWith("model_failure:") ||
        reason === "empty_reply"
      ) {
        body = `El asistente no pudo responder en ${companyName}.`;
      } else if (reason.startsWith("forbidden_topic:")) {
        body = `Hizo una consulta que requiere respuesta de un asesor en ${companyName}.`;
      } else {
        body = `Pidió hablar con una persona en ${companyName}.`;
      }
      return {
        title: `${event.leadLabel} requiere asesor`,
        body,
        tag,
        url,
      };
    }
    case "handed_off": {
      const summaryLine = firstSummaryLine(event.summary);
      return {
        title: `Lead listo para contactar · ${event.leadLabel}`,
        body: summaryLine ?? `Completó la calificación en ${companyName}.`,
        tag,
        url,
      };
    }
    case "paused_reply":
      return {
        title: `Nuevo mensaje de ${event.leadLabel}`,
        body: event.preview
          ? truncate(event.preview)
          : `Respondió en ${companyName}.`,
        tag,
        url,
      };
    case "new_lead":
      return {
        title: `Nuevo lead · ${event.leadLabel}`,
        body:
          event.source === "form"
            ? `Llegó por formulario en ${companyName}.`
            : event.preview
              ? truncate(event.preview)
              : `Escribió por primera vez en ${companyName}.`,
        tag,
        url,
      };
  }
}

type OperatorCandidate = {
  id: string;
  email: string;
  pushPreferences: unknown;
};

function preferenceAllows(
  preferences: PushPreferences,
  kind: PushEvent["kind"],
): boolean {
  switch (kind) {
    case "needs_human":
      return preferences.needsHuman;
    case "handed_off":
      return preferences.handedOff;
    case "paused_reply":
      return preferences.pausedReply;
    case "new_lead":
      return preferences.newLead;
  }
}

/**
 * Selects the unique operator emails that should receive this event. For `paused_reply` on an
 * assigned thread, notifies only the active assignee; if unassigned (or assignee archived), falls
 * back to all active operators with `pausedReply` enabled.
 */
export function selectPushRecipientEmails(
  operators: OperatorCandidate[],
  event: PushEvent,
): string[] {
  const candidates =
    event.kind === "paused_reply" && event.assignedToId
      ? (() => {
          const assignee = operators.find((op) => op.id === event.assignedToId);
          return assignee ? [assignee] : operators;
        })()
      : operators;

  const emails = new Set<string>();
  for (const operator of candidates) {
    const prefs = parsePushPreferences(operator.pushPreferences);
    if (preferenceAllows(prefs, event.kind)) {
      emails.add(operator.email.toLowerCase());
    }
  }
  return [...emails];
}

export type PushDeliverySummary = {
  sent: number;
  failed: number;
  removed: number;
};

/** Sends one payload to a set of subscriptions, deleting any that push services report as gone. */
export async function deliverPushPayload(
  ctx: AppContext,
  subscriptions: PushSubscriptionTarget[],
  payload: PushPayload,
): Promise<PushDeliverySummary> {
  if (!ctx.pushSender.enabled || subscriptions.length === 0) {
    return { sent: 0, failed: 0, removed: 0 };
  }
  const outcomes = await Promise.all(
    subscriptions.map(async (sub) => ({
      sub,
      outcome: await ctx.pushSender.send(sub, payload),
    })),
  );
  const sentIds: string[] = [];
  const goneIds: string[] = [];
  let failed = 0;

  for (const { sub, outcome } of outcomes) {
    if (outcome.status === "sent") {
      sentIds.push(sub.id);
    } else if (outcome.status === "gone") {
      goneIds.push(sub.id);
    } else {
      failed += 1;
      ctx.logger.warn(
        {
          subscriptionId: sub.id,
          statusCode: outcome.statusCode,
          error: outcome.error,
        },
        "web push delivery failed",
      );
    }
  }

  if (goneIds.length > 0) {
    await ctx.db.pushSubscription.deleteMany({
      where: { id: { in: goneIds } },
    });
  }
  if (sentIds.length > 0) {
    await ctx.db.pushSubscription.updateMany({
      where: { id: { in: sentIds } },
      data: { lastUsedAt: ctx.now() },
    });
  }

  return { sent: sentIds.length, failed, removed: goneIds.length };
}

export async function dispatchPushEvent(
  ctx: AppContext,
  event: PushEvent,
): Promise<PushDeliverySummary> {
  if (!ctx.pushSender.enabled) {
    return { sent: 0, failed: 0, removed: 0 };
  }
  const company = await ctx.db.company.findUnique({
    where: { id: event.companyId },
    select: {
      name: true,
      archivedAt: true,
      operators: {
        where: { archivedAt: null },
        select: { id: true, email: true, pushPreferences: true },
      },
    },
  });
  if (!company || company.archivedAt || company.operators.length === 0) {
    return { sent: 0, failed: 0, removed: 0 };
  }
  const emails = selectPushRecipientEmails(company.operators, event);
  if (emails.length === 0) {
    return { sent: 0, failed: 0, removed: 0 };
  }
  const subscriptions = await ctx.db.pushSubscription.findMany({
    where: { userEmail: { in: emails } },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  });
  if (subscriptions.length === 0) {
    return { sent: 0, failed: 0, removed: 0 };
  }
  const payload = formatPushNotification(event, company.name);
  return deliverPushPayload(ctx, subscriptions, payload);
}
