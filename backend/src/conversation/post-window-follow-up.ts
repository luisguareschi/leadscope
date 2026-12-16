import { loadCompany } from "../companies/load-company.js";
import type { AppContext } from "../context.js";
import { findWhatsappTemplate } from "../features/whatsapp-connection/list-whatsapp-templates.service.js";
import {
  addCalendarDays,
  localParts,
  zonedDayStart,
} from "../features/metrics/time-zone.js";
import {
  isTransientWhatsAppError,
  whatsappRecipientFor,
  type Channel,
} from "../integrations/whatsapp/channel.js";
import {
  buildTemplateBodyParameters,
  renderTemplateText,
  sanitizeTemplateParameter,
  TemplateParameterError,
  type TemplateBodyParameter,
  type WhatsAppTemplate,
} from "../integrations/whatsapp/templates.js";
import { reportError } from "../lib/monitoring.js";
import { crmRequest } from "./crm-sync.js";
import {
  FOLLOW_UP_RETRY_BACKOFF_MS,
  type FollowUpOutcome,
} from "./follow-up.js";
import { messagePreview } from "./inbound.js";
import { REPLY_WINDOW_MS } from "./reply-window.js";
import { withThreadLease } from "./thread-lease.js";

/** At most one automatic template per silence: the lead has to write back before another one. */
export const POST_WINDOW_FOLLOW_UP_MAX_COUNT = 1;
/**
 * How long after `delayHours` a silent thread still gets its template. Nights and weekends outside
 * the sending hours catch up, while turning the feature on never writes to weeks-old threads.
 */
export const POST_WINDOW_CATCHUP_HOURS = 72;
/** Extra margin so a scheduled retry is picked up by the 30s sweeper before the catch-up cutoff. */
const POST_WINDOW_RETRY_SWEEP_BUFFER_MS = 2 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** Whether the company's local hour (in `timeZone`) is inside `[startHour, endHour)`. */
export function isWithinSendingWindow(
  now: Date,
  timeZone: string,
  startHour: number,
  endHour: number,
): boolean {
  let hour: number;
  try {
    hour = localParts(now, timeZone).hour;
  } catch {
    return false;
  }
  return hour >= startHour && hour < endHour;
}

function zonedHourStart(dateStr: string, hour: number, timeZone: string): Date {
  const base = zonedDayStart(dateStr, timeZone);
  const candidate = new Date(base.getTime() + hour * HOUR_MS);
  const actual = localParts(candidate, timeZone).hour;
  if (actual === hour) return candidate;
  const diff = ((((hour - actual + 12) % 24) + 24) % 24) - 12;
  const adjusted = new Date(candidate.getTime() + diff * HOUR_MS);
  return localParts(adjusted, timeZone).hour === hour ? adjusted : candidate;
}

/**
 * Earliest instant at or after `from` inside `[startHour, endHour)` in `timeZone`.
 * Returns null if `timeZone` is invalid or `startHour >= endHour`.
 */
export function nextSendingInstant(
  from: Date,
  timeZone: string,
  startHour: number,
  endHour: number,
): Date | null {
  if (startHour >= endHour) return null;
  let local;
  try {
    local = localParts(from, timeZone);
  } catch {
    return null;
  }
  if (local.hour >= startHour && local.hour < endHour) return from;
  const firstDate =
    local.hour < startHour ? local.dateStr : addCalendarDays(local.dateStr, 1);
  const candidate = zonedHourStart(firstDate, startHour, timeZone);
  if (isWithinSendingWindow(candidate, timeZone, startHour, endHour)) {
    return candidate;
  }
  return zonedHourStart(addCalendarDays(firstDate, 1), startHour, timeZone);
}

/** A thread in one of these stages may get the template: Calificando, or the bot's own Sin respuesta. */
export function isPostWindowStage(thread: {
  stage: string;
  stageChangedByEmail: string | null;
  stageChangedById: string | null;
}): boolean {
  return (
    thread.stage === "qualifying" ||
    (thread.stage === "no_response" &&
      thread.stageChangedByEmail === null &&
      thread.stageChangedById === null)
  );
}

/** Approved, body-only, and at most one variable (the lead's name). */
export function isPostWindowTemplateEligible(
  template: WhatsAppTemplate,
): boolean {
  return (
    template.status === "APPROVED" &&
    template.unsupportedReason === null &&
    template.variables.length <= 1
  );
}

export type PostWindowTemplateParams =
  | {
      ok: true;
      bodyParameters: TemplateBodyParameter[] | undefined;
      /** What the lead receives, for the transcript. */
      body: string;
    }
  | { ok: false; reason: "template_ineligible" | "missing_variable_value" };

/**
 * The body parameters for an automatic template. Only approved, body-only templates with no
 * variable, or one variable filled with the lead's name (or the company's fallback), qualify.
 */
export function resolvePostWindowTemplateParams(
  template: WhatsAppTemplate,
  leadName: string | null,
  leadNameFallback: string,
): PostWindowTemplateParams {
  if (!isPostWindowTemplateEligible(template)) {
    return { ok: false, reason: "template_ineligible" };
  }
  if (template.variables.length === 0) {
    return {
      ok: true,
      bodyParameters: undefined,
      body: renderTemplateText(template, []),
    };
  }
  const resolved =
    sanitizeTemplateParameter(leadName ?? "") ||
    sanitizeTemplateParameter(leadNameFallback);
  if (!resolved) return { ok: false, reason: "missing_variable_value" };
  let bodyParameters: TemplateBodyParameter[] | undefined;
  try {
    bodyParameters = buildTemplateBodyParameters(template.variables, [
      resolved,
    ]);
  } catch (error) {
    if (!(error instanceof TemplateParameterError)) throw error;
    return { ok: false, reason: "missing_variable_value" };
  }
  return {
    ok: true,
    bodyParameters,
    body: renderTemplateText(template, [bodyParameters![0]!.text]),
  };
}

/**
 * Sends the company's approved WhatsApp template once to a lead who went quiet after the
 * assistant's last message and whose 24-hour window has closed. The thread keeps its stage and the
 * assistant stays on, so a reply is answered as usual (Sin respuesta returns to Calificando).
 *
 * `prefetchedTemplate` lets the sweeper read the template from Kapso once per company; undefined
 * looks it up here.
 */
export async function runPostWindowFollowUp(
  ctx: AppContext,
  threadId: string,
  prefetchedTemplate?: WhatsAppTemplate | null,
): Promise<FollowUpOutcome> {
  const leased = await withThreadLease(
    ctx,
    threadId,
    async (): Promise<FollowUpOutcome> => {
      const thread = await ctx.db.thread.findUnique({
        where: { id: threadId },
        include: { company: true },
      });
      if (!thread) return "skipped";
      if (
        thread.company.archivedAt ||
        thread.company.assistantPaused ||
        thread.paused ||
        thread.needsHuman ||
        !isPostWindowStage(thread)
      ) {
        return "skipped";
      }
      const company = loadCompany(thread.company, ctx.encryptionKey);
      const { postWindowFollowUp: settings, timezone } = company.config;
      if (!settings.enabled || !settings.template) return "skipped";
      if (thread.postWindowFollowUpCount >= POST_WINDOW_FOLLOW_UP_MAX_COUNT) {
        return "skipped";
      }
      // Form leads who never wrote, and threads the company opened, are never followed up.
      const { lastInboundAt, lastMessageAt } = thread;
      if (!lastInboundAt || !lastMessageAt) return "skipped";
      const now = ctx.now();
      // Inside the free 24-hour window the in-window follow-up applies; never pay for a template.
      if (now.getTime() - lastInboundAt.getTime() < REPLY_WINDOW_MS) {
        return "skipped";
      }
      if (
        !isWithinSendingWindow(
          now,
          timezone,
          settings.sendStartHour,
          settings.sendEndHour,
        )
      ) {
        return "skipped";
      }
      const latestAllowedMs =
        (settings.delayHours + POST_WINDOW_CATCHUP_HOURS) * HOUR_MS;
      const elapsedMs = now.getTime() - lastMessageAt.getTime();
      if (
        elapsedMs < settings.delayHours * HOUR_MS ||
        elapsedMs > latestAllowedMs
      ) {
        return "skipped";
      }
      if (
        thread.postWindowFollowUpNextAttemptAt &&
        now.getTime() < thread.postWindowFollowUpNextAttemptAt.getTime()
      ) {
        return "skipped";
      }
      const [lastMsg, unhandled] = await Promise.all([
        ctx.db.message.findFirst({
          where: { threadId },
          orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
          select: { direction: true },
        }),
        ctx.db.message.count({
          where: { threadId, direction: "inbound", handledAt: null },
        }),
      ]);
      // Waiting on the lead, with nothing of theirs left to answer.
      if (lastMsg?.direction !== "outbound" || unhandled > 0) return "skipped";

      let channel: Channel;
      try {
        channel = ctx.integrations.channelFor(company);
      } catch {
        return "skipped";
      }

      let template: WhatsAppTemplate | null;
      const prefetchedMatches =
        prefetchedTemplate !== undefined &&
        (prefetchedTemplate === null ||
          (prefetchedTemplate.name === settings.template.name &&
            prefetchedTemplate.language === settings.template.language));
      if (prefetchedMatches) {
        template = prefetchedTemplate;
      } else {
        try {
          template = await findWhatsappTemplate(ctx, company, {
            name: settings.template.name,
            language: settings.template.language,
          });
        } catch (error) {
          ctx.logger.warn(
            { err: error, threadId, companyId: company.id },
            "post-24h follow-up: could not read the template from WhatsApp",
          );
          return "skipped";
        }
      }
      if (!template) {
        ctx.logger.warn(
          {
            threadId,
            companyId: company.id,
            template: settings.template.name,
          },
          "post-24h follow-up: template is not approved or does not exist",
        );
        return "skipped";
      }
      const params = resolvePostWindowTemplateParams(
        template,
        thread.name,
        settings.template.leadNameFallback,
      );
      if (!params.ok) {
        ctx.logger.warn(
          {
            threadId,
            companyId: company.id,
            template: template.name,
            reason: params.reason,
          },
          "post-24h follow-up: template cannot be sent automatically",
        );
        if (params.reason === "missing_variable_value") {
          // Leave `lastPostWindowFollowUpAt` null so fixing the fallback, switching templates, or
          // filling the lead's name can rescue these rows without polling Kapso on every sweep.
          await ctx.db.thread.updateMany({
            where: { id: threadId, lastInboundAt },
            data: {
              postWindowFollowUpCount: POST_WINDOW_FOLLOW_UP_MAX_COUNT,
              postWindowFollowUpAttempts: 0,
              postWindowFollowUpNextAttemptAt: null,
            },
          });
        }
        return "skipped";
      }

      // Re-check before sending: a person pausing or moving the lead, or the lead replying, wins.
      const latest = await ctx.db.thread.findUnique({
        where: { id: threadId },
        select: {
          paused: true,
          needsHuman: true,
          stage: true,
          stageChangedByEmail: true,
          stageChangedById: true,
          lastInboundAt: true,
          postWindowFollowUpCount: true,
          company: { select: { assistantPaused: true, archivedAt: true } },
        },
      });
      if (
        !latest ||
        latest.paused ||
        latest.needsHuman ||
        !isPostWindowStage(latest) ||
        latest.postWindowFollowUpCount >= POST_WINDOW_FOLLOW_UP_MAX_COUNT ||
        latest.company.assistantPaused ||
        latest.company.archivedAt ||
        (latest.lastInboundAt &&
          latest.lastInboundAt.getTime() > lastInboundAt.getTime())
      ) {
        return "skipped";
      }

      let waMessageId: string | null = null;
      let sendCause: unknown = null;
      let sendError: string | null = null;
      try {
        ({ waMessageId } = await channel.sendTemplate({
          ...whatsappRecipientFor(thread),
          name: template.name,
          language: template.language,
          bodyParameters: params.bodyParameters,
        }));
      } catch (error) {
        sendCause = error;
        sendError = error instanceof Error ? error.message : String(error);
      }

      const sentAt = ctx.now();
      // A lead who wrote while this was sending reset the count; keep that reset.
      const sameSilence = { id: threadId, lastInboundAt };
      if (sendError !== null) {
        const backoffMs = isTransientWhatsAppError(sendCause)
          ? FOLLOW_UP_RETRY_BACKOFF_MS[thread.postWindowFollowUpAttempts]
          : undefined;
        const retryAt =
          backoffMs !== undefined
            ? new Date(sentAt.getTime() + backoffMs)
            : null;
        const earliestAttempt = retryAt
          ? nextSendingInstant(
              retryAt,
              timezone,
              settings.sendStartHour,
              settings.sendEndHour,
            )
          : null;
        if (
          retryAt !== null &&
          earliestAttempt !== null &&
          earliestAttempt.getTime() + POST_WINDOW_RETRY_SWEEP_BUFFER_MS <=
            lastMessageAt.getTime() + latestAllowedMs
        ) {
          ctx.logger.warn(
            {
              err: sendCause,
              threadId,
              companyId: company.id,
              attempt: thread.postWindowFollowUpAttempts + 1,
              retryAt,
            },
            "post-24h follow-up template failed transiently; scheduling retry",
          );
          await ctx.db.thread.updateMany({
            where: {
              ...sameSilence,
              paused: false,
              needsHuman: false,
              stage: thread.stage,
              stageChangedAt: thread.stageChangedAt,
            },
            data: {
              postWindowFollowUpAttempts: thread.postWindowFollowUpAttempts + 1,
              postWindowFollowUpNextAttemptAt: retryAt,
            },
          });
          return "failed";
        }

        const attempts = thread.postWindowFollowUpAttempts + 1;
        ctx.logger.error(
          { err: sendCause, threadId, companyId: company.id, attempts },
          "post-24h follow-up template failed",
        );
        reportError(sendCause, {
          job: "whatsapp_post_window_follow_up",
          companyId: company.id,
          threadId,
          attempts,
        });
      }

      const hubspot = sendError === null && company.hubspot.enabled;
      await ctx.db.$transaction([
        ctx.db.message.create({
          data: {
            companyId: company.id,
            threadId,
            direction: "outbound",
            type: "template",
            body: params.body,
            waMessageId,
            status: sendError ? "failed" : "sent",
            error: sendError?.slice(0, 500) ?? null,
            sentAt,
          },
        }),
        ctx.db.thread.updateMany({
          where: sameSilence,
          data: {
            postWindowFollowUpCount: { increment: 1 },
            lastPostWindowFollowUpAt: sentAt,
            postWindowFollowUpAttempts: 0,
            postWindowFollowUpNextAttemptAt: null,
          },
        }),
        ctx.db.thread.updateMany({
          where: {
            id: threadId,
            OR: [{ lastMessageAt: null }, { lastMessageAt: { lte: sentAt } }],
          },
          data: {
            lastMessageAt: sentAt,
            lastMessagePreview: messagePreview("template", params.body),
          },
        }),
        ...(hubspot
          ? [
              ctx.db.thread.update({
                where: { id: threadId },
                data: crmRequest(thread.crmPendingAction ?? "update"),
              }),
            ]
          : []),
      ]);
      if (hubspot) ctx.crm.schedule(threadId);
      return sendError ? "failed" : "sent";
    },
  );
  return leased.claimed ? leased.result : "busy";
}
