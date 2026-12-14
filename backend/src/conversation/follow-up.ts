import { loadCompany } from "../companies/load-company.js";
import type { AppContext } from "../context.js";
import { capReply } from "../engine/guardrails.js";
import { buildChatTurns } from "../engine/history.js";
import {
  isTransientWhatsAppError,
  whatsappRecipientFor,
  type Channel,
} from "../integrations/whatsapp/channel.js";
import { reportError } from "../lib/monitoring.js";
import { messagePreview } from "./inbound.js";
import { callModel } from "./process-thread.js";
import { REPLY_WINDOW_MS } from "./reply-window.js";
import { loadSystemPrompt } from "./system-prompt.js";
import { withThreadLease } from "./thread-lease.js";

/** Leave a 30-minute safety margin before WhatsApp's 24-hour window closes. */
const FOLLOW_UP_WINDOW_MARGIN_MS = 30 * 60 * 1000;
/** Extra margin so a scheduled retry is picked up by the 30s sweeper before the 23.5h cutoff. */
const FOLLOW_UP_RETRY_SWEEP_BUFFER_MS = 2 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** Backoff schedule before retrying a follow-up after a transient WhatsApp 5xx / #131000 error. */
export const FOLLOW_UP_RETRY_BACKOFF_MS = [
  15 * 60 * 1000,
  45 * 60 * 1000,
  90 * 60 * 1000,
] as const;

export type FollowUpOutcome = "sent" | "skipped" | "failed" | "busy";

/**
 * Generates and sends one contextual bot follow-up within WhatsApp's 24-hour window for a
 * qualifying thread that has gone quiet after the assistant's last message.
 */
export async function runFollowUpTurn(
  ctx: AppContext,
  threadId: string,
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
        thread.stage !== "qualifying"
      ) {
        return "skipped";
      }
      const company = loadCompany(thread.company, ctx.encryptionKey);
      const { followUp } = company.config;
      if (!followUp.enabled || thread.followUpCount >= followUp.maxCount) {
        return "skipped";
      }
      const now = ctx.now();
      if (!thread.lastInboundAt || !thread.lastMessageAt) return "skipped";
      // Must still have enough time inside WhatsApp's 24-hour window.
      if (
        now.getTime() - thread.lastInboundAt.getTime() >=
        REPLY_WINDOW_MS - FOLLOW_UP_WINDOW_MARGIN_MS
      ) {
        return "skipped";
      }
      // Last message must be outbound (waiting on the lead) and older than delayHours.
      const lastMsg = await ctx.db.message.findFirst({
        where: { threadId },
        orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
        select: { direction: true },
      });
      if (lastMsg?.direction !== "outbound") return "skipped";
      const referenceAt = thread.lastFollowUpAt ?? thread.lastMessageAt;
      const elapsedMs = now.getTime() - referenceAt.getTime();
      if (elapsedMs < followUp.delayHours * HOUR_MS) {
        return "skipped";
      }
      if (
        thread.followUpNextAttemptAt &&
        now.getTime() < thread.followUpNextAttemptAt.getTime()
      ) {
        return "skipped";
      }
      // Never follow up if an unhandled inbound message is already queued.
      const unhandled = await ctx.db.message.count({
        where: { threadId, direction: "inbound", handledAt: null },
      });
      if (unhandled > 0) return "skipped";

      let channel: Channel;
      try {
        channel = ctx.integrations.channelFor(company);
      } catch {
        return "skipped";
      }

      let llm;
      try {
        llm = ctx.integrations.llmFor(company);
      } catch {
        return "skipped";
      }

      const [{ system, documents, sendableFiles }, recent] = await Promise.all([
        loadSystemPrompt(ctx, company),
        ctx.db.message.findMany({
          where: { threadId },
          orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
          take: company.config.llm.historyLimit,
          select: {
            direction: true,
            type: true,
            body: true,
            sentByEmail: true,
            imported: true,
            sentFromWhatsappApp: true,
            mediaFileName: true,
          },
        }),
      ]);

      // Anthropic's Messages API rejects a trailing `assistant` turn when forced `tool_choice` is
      // active. Append a synthetic `user` turn so the conversation always ends with `role: "user"`.
      const turns = buildChatTurns(
        recent.reverse(),
        company.config.llm.historyLimit,
        thread.source,
      );
      const messages = [
        ...turns,
        {
          role: "user" as const,
          content:
            "[System: the lead has not replied yet. Write a brief, friendly follow-up message in the company's tone.]",
        },
      ];

      // Pass `sendableFiles` so `submit_turn` keeps the exact same tool schema as regular turns
      // and hits Anthropic's cached `tools + system` prefix; follow-ups never send files anyway.
      const { input, usage } = await callModel(ctx, llm, company, {
        thread,
        threadId,
        system,
        documents,
        sendableFiles,
        messages,
        followUpHours: Math.max(1, Math.round(elapsedMs / HOUR_MS)),
      });

      // Record attempt/usage even when skipped or failed so the 30s sweeper never loops on the
      // same thread or drops Anthropic spend accounting.
      const recordNoSend = async (capAttempts: boolean) => {
        const at = ctx.now();
        await ctx.db.$transaction([
          ctx.db.thread.update({
            where: { id: threadId },
            data: {
              lastFollowUpAt: at,
              followUpCount: capAttempts ? followUp.maxCount : { increment: 1 },
              followUpAttempts: 0,
              followUpNextAttemptAt: null,
            },
          }),
          ...(usage
            ? [
                ctx.db.llmUsage.create({
                  data: { companyId: company.id, threadId, ...usage },
                }),
              ]
            : []),
        ]);
      };

      if (input.kind !== "model") {
        await recordNoSend(false);
        return "failed";
      }
      if (input.output.forbiddenTopic || input.output.needsHuman) {
        await recordNoSend(true);
        return "skipped";
      }
      const reply = capReply(input.output.reply, company.config.maxReplyChars);
      if (!reply) {
        await recordNoSend(false);
        return "failed";
      }

      // Re-check before sending: a person pausing or the lead replying wins.
      const latest = await ctx.db.thread.findUnique({
        where: { id: threadId },
        select: {
          paused: true,
          needsHuman: true,
          stage: true,
          lastInboundAt: true,
          company: { select: { assistantPaused: true, archivedAt: true } },
        },
      });
      if (
        !latest ||
        latest.paused ||
        latest.needsHuman ||
        latest.stage !== "qualifying" ||
        latest.company.assistantPaused ||
        latest.company.archivedAt ||
        (latest.lastInboundAt &&
          latest.lastInboundAt.getTime() > thread.lastInboundAt.getTime())
      ) {
        return "skipped";
      }

      let waMessageId: string | null = null;
      let sendError: string | null = null;
      let sendCause: unknown = null;
      try {
        ({ waMessageId } = await channel.sendText({
          ...whatsappRecipientFor(thread),
          body: reply,
        }));
      } catch (error) {
        sendCause = error;
        sendError = error instanceof Error ? error.message : String(error);
      }

      const sentAt = ctx.now();
      if (sendError !== null) {
        const backoffMs = isTransientWhatsAppError(sendCause)
          ? FOLLOW_UP_RETRY_BACKOFF_MS[thread.followUpAttempts]
          : undefined;
        const retryAt =
          backoffMs !== undefined
            ? new Date(sentAt.getTime() + backoffMs)
            : null;
        const canRetryLater =
          retryAt !== null &&
          retryAt.getTime() - thread.lastInboundAt.getTime() <
            REPLY_WINDOW_MS -
              FOLLOW_UP_WINDOW_MARGIN_MS -
              FOLLOW_UP_RETRY_SWEEP_BUFFER_MS;

        if (canRetryLater) {
          ctx.logger.warn(
            {
              err: sendCause,
              threadId,
              companyId: company.id,
              attempt: thread.followUpAttempts + 1,
              retryAt,
            },
            "follow-up whatsapp send failed transiently; scheduling retry",
          );
          await ctx.db.$transaction([
            ctx.db.thread.updateMany({
              where: {
                id: threadId,
                lastInboundAt: thread.lastInboundAt,
                paused: false,
                stage: "qualifying",
              },
              data: {
                followUpAttempts: thread.followUpAttempts + 1,
                followUpNextAttemptAt: retryAt,
              },
            }),
            ...(usage
              ? [
                  ctx.db.llmUsage.create({
                    data: { companyId: company.id, threadId, ...usage },
                  }),
                ]
              : []),
          ]);
          return "failed";
        }

        const attempts = thread.followUpAttempts + 1;
        ctx.logger.error(
          { err: sendCause, threadId, companyId: company.id, attempts },
          "follow-up whatsapp send failed",
        );
        reportError(sendCause, {
          job: "whatsapp_follow_up",
          companyId: company.id,
          threadId,
          attempts,
        });
      }

      await ctx.db.$transaction([
        ctx.db.message.create({
          data: {
            companyId: company.id,
            threadId,
            direction: "outbound",
            type: "text",
            body: reply,
            waMessageId,
            status: sendError ? "failed" : "sent",
            error: sendError?.slice(0, 500) ?? null,
            sentAt,
          },
        }),
        ctx.db.thread.update({
          where: { id: threadId },
          data: {
            followUpCount: { increment: 1 },
            lastFollowUpAt: sentAt,
            followUpAttempts: 0,
            followUpNextAttemptAt: null,
            lastMessageAt: sentAt,
            lastMessagePreview: messagePreview("text", reply),
          },
        }),
        ...(usage
          ? [
              ctx.db.llmUsage.create({
                data: { companyId: company.id, threadId, ...usage },
              }),
            ]
          : []),
      ]);

      return sendError ? "failed" : "sent";
    },
  );
  return leased.claimed ? leased.result : "busy";
}
