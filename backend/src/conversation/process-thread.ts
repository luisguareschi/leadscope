import { loadCompany, type LoadedCompany } from "../companies/load-company.js";
import type { AppContext } from "../context.js";
import {
  buildChatTurns,
  type ChatTurn,
  type HistoryMessage,
  type ImageAttachment,
} from "../engine/history.js";
import { orderOutboundSteps } from "../engine/outbound-order.js";
import {
  buildTurnContext,
  type KnowledgeDocument,
  type PromptThread,
  type SendableFile,
} from "../engine/prompt.js";
import { collectedOf, decideTurn } from "../engine/turn.js";
import type {
  Collected,
  CrmActionKind,
  TurnDecision,
  TurnInput,
} from "../engine/types.js";
import {
  isWhatsappImageMime,
  prepareOutboundMedia,
} from "../features/knowledge/whatsapp-image.js";
import type { Prisma, Thread } from "../generated/prisma/client.js";
import {
  whatsappRecipientFor,
  type Channel,
} from "../integrations/whatsapp/channel.js";
import { normalizeVisionMimeType } from "../integrations/whatsapp/kapso/kapso-channel.js";
import { reportError } from "../lib/monitoring.js";
import { InvalidModelOutputError } from "../llm/anthropic.js";
import type { LlmClient, LlmUsageRecord } from "../llm/types.js";
import { crmRequest } from "./crm-sync.js";
import { messagePreview } from "./inbound.js";
import { leadLabelOf } from "./push-notify.js";
import { isWithinReplyWindow } from "./reply-window.js";
import { loadSystemPrompt } from "./system-prompt.js";
import { withThreadLease } from "./thread-lease.js";
import { rulesFor } from "./turn-rules.js";

export type TurnOutcome =
  | "replied"
  | "send_failed"
  | "no_pending"
  | "silenced"
  | "window_closed"
  | "company_archived"
  | "company_paused"
  | "busy";

const MAX_IMAGES_PER_TURN = 3;

/** Natural typing pause between consecutive WhatsApp bubbles in the same turn. */
export function interMessageDelayMs(nextBody: string): number {
  return Math.min(1_400, Math.max(500, 350 + nextBody.length * 8));
}

/** Pause after a file, so WhatsApp shows it before the next send lands. */
export const POST_MEDIA_DELAY_MS = 1_500;

function sameCollected(a: Collected, b: Collected): boolean {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => a[key] === b[key])
  );
}

/** HubSpot has never had this lead, or the turn changed what its property shows. */
function crmChanged(thread: Thread, decision: TurnDecision): boolean {
  if (thread.crmSyncedAt === null && thread.crmPendingAction === null)
    return true;
  return (
    !sameCollected(collectedOf(thread.collected), decision.fields.collected) ||
    thread.summary !== decision.summary ||
    thread.callTime !== decision.fields.callTime ||
    thread.stage !== decision.stage
  );
}

function modelFailure(
  ctx: AppContext,
  error: unknown,
  log: { threadId: string | null; companyId: string },
): ModelCall {
  const reason = error instanceof Error ? error.message : String(error);
  const outputMeta =
    error instanceof InvalidModelOutputError
      ? {
          stopReason: error.stopReason,
          stopDetails: error.stopDetails,
          thinkingTokens: error.thinkingTokens,
        }
      : undefined;
  ctx.logger.error({ err: error, ...log, ...outputMeta }, "model call failed");
  reportError(error, {
    job: "model_call",
    companyId: log.companyId,
    threadId: log.threadId,
    ...(outputMeta
      ? {
          stopReason: outputMeta.stopReason,
          stopDetails: outputMeta.stopDetails
            ? JSON.stringify(outputMeta.stopDetails).slice(0, 500)
            : null,
          thinkingTokens: outputMeta.thinkingTokens,
        }
      : {}),
  });
  return {
    input: { kind: "model_failure", reason: reason.slice(0, 200) },
    usage:
      error instanceof InvalidModelOutputError ? (error.usage ?? null) : null,
  };
}

export type ModelCall = { input: TurnInput; usage: LlmUsageRecord | null };

/**
 * One model call for a lead's turn: the turn context from the lead's state, then `complete()`. An
 * error from the model becomes a `model_failure` turn. WhatsApp, follow-ups, and the panel's test
 * chat (Probar asistente) all go through it, so they cannot drift apart.
 */
export async function callModel(
  ctx: AppContext,
  llm: LlmClient,
  company: LoadedCompany,
  turn: {
    thread: PromptThread;
    /** Null for the panel's test chat, which has no stored thread. */
    threadId: string | null;
    system: string;
    documents: KnowledgeDocument[];
    sendableFiles?: SendableFile[];
    messages: ChatTurn[];
    followUpHours?: number;
  },
): Promise<ModelCall> {
  const { config } = company;
  try {
    const result = await llm.complete({
      model: config.llm.model,
      temperature: config.llm.temperature,
      timeoutMs: config.llm.timeoutMs,
      system: turn.system,
      turnContext: buildTurnContext(
        turn.thread,
        config,
        company.name,
        ctx.now(),
        turn.followUpHours !== undefined
          ? { followUpHours: turn.followUpHours }
          : undefined,
      ),
      messages: turn.messages,
      scenario: {
        thread: turn.thread,
        config,
        companyName: company.name,
        documents: turn.documents,
        sendableFiles: turn.sendableFiles,
        followUp: turn.followUpHours !== undefined,
      },
    });
    if (result.meta) {
      const logFields = {
        companyId: company.id,
        threadId: turn.threadId,
        model: result.usage.model,
        outputTokens: result.usage.outputTokens,
        thinkingTokens: result.meta.thinkingTokens,
        stopReason: result.meta.stopReason,
        stopDetails: result.meta.stopDetails,
        attempts: result.meta.attempts,
      };
      if (
        result.meta.attempts > 1 ||
        (result.meta.stopReason !== null &&
          result.meta.stopReason !== "tool_use")
      ) {
        ctx.logger.warn(logFields, "model call completed with unusual status");
      } else {
        ctx.logger.debug(logFields, "model call completed");
      }
    }
    return {
      input: { kind: "model", output: result.output },
      usage: result.usage,
    };
  } catch (error) {
    return modelFailure(ctx, error, {
      threadId: turn.threadId,
      companyId: company.id,
    });
  }
}

async function loadImageAttachment(
  ctx: AppContext,
  mediaPath: string,
  mediaMimeType: string | null,
): Promise<ImageAttachment | null> {
  try {
    const stored = await ctx.storage.download(mediaPath);
    const mediaType =
      normalizeVisionMimeType(mediaMimeType) ??
      normalizeVisionMimeType(stored.contentType);
    if (!mediaType) return null;
    return { mediaType, base64: stored.data.toString("base64") };
  } catch (error) {
    ctx.logger.warn(
      { err: error, mediaPath },
      "could not load stored inbound image for vision",
    );
    return null;
  }
}

type PendingMessage = {
  id: string;
  type: string;
  body: string;
  mediaPath: string | null;
  mediaMimeType: string | null;
  mediaFileName: string | null;
};

async function askModel(
  ctx: AppContext,
  company: LoadedCompany,
  thread: Thread,
  pending: PendingMessage[],
): Promise<ModelCall> {
  const { config } = company;
  try {
    // Inside the try: on WhatsApp a missing key is a model failure, so the bot stops and says so.
    const llm = ctx.integrations.llmFor(company);
    const pendingWindow = pending.slice(-config.llm.historyLimit);
    const priorLimit = Math.max(
      0,
      config.llm.historyLimit - pendingWindow.length,
    );
    const [{ system, documents, sendableFiles }, prior] = await Promise.all([
      loadSystemPrompt(ctx, company),
      priorLimit > 0
        ? ctx.db.message.findMany({
            where: {
              threadId: thread.id,
              id: { notIn: pending.map((message) => message.id) },
              OR: [{ direction: "outbound" }, { handledAt: { not: null } }],
            },
            orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
            take: priorLimit,
            select: {
              direction: true,
              type: true,
              body: true,
              sentByEmail: true,
              imported: true,
              sentFromWhatsappApp: true,
              mediaFileName: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const history: HistoryMessage[] = prior.reverse().map((msg) => ({
      direction: msg.direction,
      type: msg.type,
      body: msg.body,
      sentByEmail: msg.sentByEmail,
      imported: msg.imported,
      sentFromWhatsappApp: msg.sentFromWhatsappApp,
      mediaFileName: msg.mediaFileName,
      image: null,
    }));

    let attachedImages = 0;
    for (const msg of pendingWindow) {
      let image: ImageAttachment | null = null;
      if (
        msg.type === "image" &&
        msg.mediaPath &&
        attachedImages < MAX_IMAGES_PER_TURN
      ) {
        image = await loadImageAttachment(
          ctx,
          msg.mediaPath,
          msg.mediaMimeType,
        );
        if (image) attachedImages += 1;
      }
      history.push({
        direction: "inbound",
        type: msg.type,
        body: msg.body,
        sentByEmail: null,
        mediaFileName: msg.mediaFileName,
        image,
      });
    }

    return await callModel(ctx, llm, company, {
      thread,
      threadId: thread.id,
      system,
      documents,
      sendableFiles,
      messages: buildChatTurns(history, config.llm.historyLimit, thread.source),
    });
  } catch (error) {
    return modelFailure(ctx, error, {
      threadId: thread.id,
      companyId: company.id,
    });
  }
}

type PublicFile = {
  id: string;
  name: string;
  mimeType: string;
  storagePath: string;
};

/**
 * The public KnowledgeFiles the model asked to send via `sendFileIds`, in its order. Internal
 * files, and files of another company, are never sent.
 */
async function loadPublicFiles(
  ctx: AppContext,
  companyId: string,
  fileIds: string[],
): Promise<PublicFile[]> {
  if (fileIds.length === 0) return [];
  const rows = await ctx.db.knowledgeFile.findMany({
    where: {
      id: { in: fileIds },
      companyId,
      visibility: "public",
      storagePath: { not: null },
    },
    select: { id: true, name: true, mimeType: true, storagePath: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return fileIds.flatMap((id) => {
    const file = byId.get(id);
    return file?.storagePath
      ? [{ ...file, storagePath: file.storagePath }]
      : [];
  });
}

/** How many times a turn may drop its unsent reply to answer messages that arrived meanwhile. */
const MAX_RECOLLECTS = 1;

function loadPending(ctx: AppContext, threadId: string) {
  return ctx.db.message.findMany({
    where: { threadId, direction: "inbound", handledAt: null },
    orderBy: [{ sentAt: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      type: true,
      body: true,
      mediaPath: true,
      mediaMimeType: true,
      mediaFileName: true,
      waMessageId: true,
      sentAt: true,
    },
  });
}

/** The lead wrote something this turn is not answering. */
async function hasNewerInbound(
  ctx: AppContext,
  threadId: string,
  knownPendingIds: string[],
): Promise<boolean> {
  const newer = await ctx.db.message.findFirst({
    where: {
      threadId,
      direction: "inbound",
      handledAt: null,
      id: { notIn: knownPendingIds },
    },
    select: { id: true },
  });
  return newer !== null;
}

function hasUnderstandableInput(pending: PendingMessage[]): boolean {
  return pending.some(
    (message) =>
      message.body.trim().length > 0 ||
      (message.type === "image" &&
        Boolean(message.mediaPath) &&
        normalizeVisionMimeType(message.mediaMimeType) !== null),
  );
}

async function runTurn(
  ctx: AppContext,
  threadId: string,
): Promise<TurnOutcome> {
  const thread = await ctx.db.thread.findUnique({
    where: { id: threadId },
    include: { company: true },
  });
  if (!thread) return "no_pending";
  let pending = await loadPending(ctx, threadId);
  if (pending.length === 0) return "no_pending";
  let pendingIds = pending.map((message) => message.id);
  const markHandled = () =>
    ctx.db.message.updateMany({
      where: { id: { in: pendingIds } },
      data: { handledAt: ctx.now() },
    });

  if (thread.company.archivedAt) {
    await markHandled();
    return "company_archived";
  }
  if (thread.company.assistantPaused) {
    await markHandled();
    return "company_paused";
  }
  if (thread.paused || thread.needsHuman) {
    await markHandled();
    return "silenced";
  }
  if (!isWithinReplyWindow(thread.lastInboundAt, ctx.now())) {
    await markHandled();
    ctx.logger.warn(
      { threadId, companyId: thread.companyId },
      "reply window closed; not answering",
    );
    return "window_closed";
  }

  const company = loadCompany(thread.company, ctx.encryptionKey);
  let channel: Channel;
  try {
    channel = ctx.integrations.channelFor(company);
  } catch (error) {
    ctx.logger.error(
      { err: error, threadId, companyId: company.id },
      "whatsapp channel unavailable",
    );
    await markHandled();
    await ctx.db.thread.update({
      where: { id: threadId },
      data: {
        needsHuman: true,
        needsHumanReason: "channel_unavailable",
        ...(company.hubspot.enabled ? crmRequest("needs_human") : {}),
      },
    });
    if (company.hubspot.enabled) ctx.crm.schedule(threadId);
    if (!thread.needsHuman) {
      ctx.push.enqueue({
        kind: "needs_human",
        companyId: company.id,
        threadId,
        leadLabel: leadLabelOf(thread),
        reason: "channel_unavailable",
      });
    }
    return "send_failed";
  }
  let lastWaId = pending.at(-1)?.waMessageId;
  if (lastWaId) void channel.markReadWithTyping(lastWaId);

  // Every model call is paid for, including a reply dropped for a newer message.
  const usages: LlmUsageRecord[] = [];
  const usageWrites = () =>
    usages.map((usage) =>
      ctx.db.llmUsage.create({
        data: { companyId: company.id, threadId, ...usage },
      }),
    );
  const stopWithoutReply = async (outcome: TurnOutcome) => {
    await ctx.db.$transaction([markHandled(), ...usageWrites()]);
    return outcome;
  };

  let decision: TurnDecision;
  for (let recollects = 0; ; recollects += 1) {
    const fallbackKind: "unavailable" | "non_text" = pending.every(
      (message) => message.type === "unavailable",
    )
      ? "unavailable"
      : "non_text";
    const { input, usage } = hasUnderstandableInput(pending)
      ? await askModel(ctx, company, thread, pending)
      : { input: { kind: fallbackKind } as TurnInput, usage: null };
    if (usage) usages.push(usage);
    decision = decideTurn(thread, input, rulesFor(company));

    // A person who paused the thread, paused the company assistant, or wrote to the lead while
    // the model was answering wins.
    const latest = await ctx.db.thread.findUnique({
      where: { id: threadId },
      select: { paused: true, company: { select: { assistantPaused: true } } },
    });
    if (!latest) {
      await markHandled();
      return "silenced";
    }
    if (latest.company.assistantPaused)
      return stopWithoutReply("company_paused");
    if (latest.paused) return stopWithoutReply("silenced");

    // The lead wrote again while the model was answering: nothing is sent yet, so answer
    // everything together instead of replying to half of it.
    if (
      recollects >= MAX_RECOLLECTS ||
      !(await hasNewerInbound(ctx, threadId, pendingIds))
    )
      break;
    pending = await loadPending(ctx, threadId);
    pendingIds = pending.map((message) => message.id);
    const newestWaId = pending.at(-1)?.waMessageId;
    if (newestWaId && newestWaId !== lastWaId) {
      lastWaId = newestWaId;
      void channel.markReadWithTyping(newestWaId);
    }
  }

  const publicFiles = await loadPublicFiles(
    ctx,
    company.id,
    decision.sendFileIds,
  );
  const steps = orderOutboundSteps(decision.replies, publicFiles);

  type Attempt = {
    waMessageId: string | null;
    status: "sent" | "failed";
    error: string | null;
    sentAt: Date;
  };
  type AttemptedStep =
    | (Attempt & { kind: "text"; body: string })
    | (Attempt & {
        kind: "file";
        mediaKind: "image" | "document";
        mediaPath: string;
        mediaMimeType: string | null;
        mediaFileName: string;
      });
  const attempted: AttemptedStep[] = [];
  let sendError: string | null = null;
  let lastSentAtMs = 0;
  // Strictly monotonic, so `orderBy: { sentAt: "asc" }` keeps the send order even when a frozen
  // clock returns the same instant.
  const nextSentAt = () => {
    const nowMs = ctx.now().getTime();
    lastSentAtMs = nowMs <= lastSentAtMs ? lastSentAtMs + 1 : nowMs;
    return new Date(lastSentAtMs);
  };

  for (const [index, step] of steps.entries()) {
    if (index > 0) {
      const afterFile = steps[index - 1]!.kind === "file";
      const delayMs = afterFile
        ? step.kind === "text"
          ? Math.max(POST_MEDIA_DELAY_MS, interMessageDelayMs(step.body))
          : POST_MEDIA_DELAY_MS
        : interMessageDelayMs(
            step.kind === "text" ? step.body : step.file.name,
          );
      await ctx.sleep(delayMs);
      const midCheck = await ctx.db.thread.findUnique({
        where: { id: threadId },
        select: {
          paused: true,
          company: { select: { assistantPaused: true } },
        },
      });
      if (!midCheck) {
        return "silenced";
      }
      if (midCheck.paused || midCheck.company.assistantPaused) break;
      // The lead wrote again: the rest of this reply is stale. The new message stays unhandled,
      // so the next turn answers it with everything sent so far.
      if (await hasNewerInbound(ctx, threadId, pendingIds)) break;
    }

    if (step.kind === "text") {
      let waMessageId: string | null = null;
      let bubbleError: string | null = null;
      try {
        ({ waMessageId } = await channel.sendText({
          ...whatsappRecipientFor(thread),
          body: step.body,
        }));
      } catch (error) {
        bubbleError = error instanceof Error ? error.message : String(error);
        ctx.logger.error(
          { err: error, threadId, companyId: company.id, stepIndex: index },
          "whatsapp send failed",
        );
        reportError(error, {
          job: "whatsapp_send_text",
          companyId: company.id,
          threadId,
          stepIndex: index,
        });
      }
      attempted.push({
        kind: "text",
        body: step.body,
        waMessageId,
        status: bubbleError ? "failed" : "sent",
        error: bubbleError?.slice(0, 500) ?? null,
        sentAt: nextSentAt(),
      });
      if (bubbleError) {
        sendError = bubbleError;
        break;
      }
      continue;
    }

    // A file that fails is recorded as failed, and the turn goes on: the lead still gets the rest.
    const { file } = step;
    let mediaKind: "image" | "document" = isWhatsappImageMime(file.mimeType)
      ? "image"
      : "document";
    let storedMimeType: string | null = file.mimeType;
    let waMessageId: string | null = null;
    let fileError: string | null = null;
    try {
      const stored = await ctx.storage.download(file.storagePath);
      const sourceMimeType = file.mimeType || stored.contentType;
      storedMimeType = sourceMimeType;
      const prepared = await prepareOutboundMedia({
        data: stored.data,
        mimeType: sourceMimeType,
        fileName: file.name,
      });
      mediaKind = prepared.kind;
      ({ waMessageId } = await channel.sendMedia({
        ...whatsappRecipientFor(thread),
        kind: prepared.kind,
        data: prepared.data,
        mimeType: prepared.mimeType,
        fileName: prepared.fileName,
      }));
    } catch (error) {
      fileError = error instanceof Error ? error.message : String(error);
      ctx.logger.error(
        { err: error, threadId, companyId: company.id, fileId: file.id },
        "failed to send public knowledge file",
      );
      reportError(error, {
        job: "whatsapp_send_media",
        companyId: company.id,
        threadId,
        fileId: file.id,
      });
    }
    attempted.push({
      kind: "file",
      mediaKind,
      mediaPath: file.storagePath,
      mediaMimeType: storedMimeType,
      mediaFileName: file.name,
      waMessageId,
      status: fileError ? "failed" : "sent",
      error: fileError?.slice(0, 500) ?? null,
      sentAt: nextSentAt(),
    });
  }

  const lastAttempt = attempted.at(-1)!;
  const sentAt = lastAttempt.sentAt;
  const needsHumanReason = sendError
    ? `send_failed: ${sendError.slice(0, 200)}`
    : decision.needsHuman?.reason;
  const crmAction: CrmActionKind | null = !company.hubspot.enabled
    ? null
    : (decision.crm ??
      (sendError ? "needs_human" : null) ??
      (crmChanged(thread, decision) ? "update" : null));
  // The queue counts from the lead message that qualified them; anything later is "wrote again".
  const handedOff =
    decision.stage === "to_contact" && thread.stage !== "to_contact";
  const qualifiedAt = pending.at(-1)?.sentAt ?? sentAt;
  // Only what this turn changed is written, merged into the row as it is now, so a person who
  // edited the lead's data while the model was answering keeps their edit.
  const collectedBefore = collectedOf(thread.collected);
  const collectedChanges = Object.fromEntries(
    Object.entries(decision.fields.collected).filter(
      ([key, value]) => collectedBefore[key] !== value,
    ),
  );
  const callTimeChanged = decision.fields.callTime !== thread.callTime;

  const txOps: Prisma.PrismaPromise<unknown>[] = [
    ...attempted.map((step) =>
      ctx.db.message.create({
        data: {
          companyId: company.id,
          threadId,
          direction: "outbound",
          ...(step.kind === "text"
            ? { type: "text", body: step.body }
            : {
                type: step.mediaKind,
                body: "",
                mediaPath: step.mediaPath,
                mediaMimeType: step.mediaMimeType,
                mediaFileName: step.mediaFileName,
              }),
          waMessageId: step.waMessageId,
          status: step.status,
          error: step.error,
          sentAt: step.sentAt,
        },
      }),
    ),
    ctx.db.message.updateMany({
      where: { id: { in: pendingIds } },
      data: { handledAt: sentAt },
    }),
    ctx.db.thread.update({
      where: { id: threadId },
      data: {
        ...(callTimeChanged ? { callTime: decision.fields.callTime } : {}),
        summary: decision.summary,
        ...(needsHumanReason ? { needsHuman: true, needsHumanReason } : {}),
        ...(crmAction ? crmRequest(crmAction) : {}),
      },
    }),
    ...(Object.keys(collectedChanges).length > 0
      ? [
          ctx.db
            .$executeRaw`UPDATE "Thread" SET "collected" = "collected" || ${JSON.stringify(collectedChanges)}::jsonb WHERE "id" = ${threadId}`,
        ]
      : []),
    // Conditional so an earlier bubble never clobbers a newer advisor takeover or inbound message.
    ctx.db.thread.updateMany({
      where: {
        id: threadId,
        OR: [{ lastMessageAt: null }, { lastMessageAt: { lte: sentAt } }],
      },
      data: {
        lastMessageAt: sentAt,
        lastMessagePreview:
          lastAttempt.kind === "text"
            ? messagePreview("text", lastAttempt.body)
            : messagePreview(lastAttempt.mediaKind, lastAttempt.mediaFileName),
      },
    }),
  ];
  const stageUpdateIndex = txOps.length;
  txOps.push(
    // Conditional, so a person who picked a stage during this turn keeps it, with the
    // conversation step that goes with it.
    ctx.db.thread.updateMany({
      where: {
        id: threadId,
        stage: thread.stage,
        stageChangedAt: thread.stageChangedAt,
      },
      data: {
        state: decision.state,
        ...(decision.stage !== thread.stage
          ? {
              stage: decision.stage,
              stageChangedAt: sentAt,
              stageChangedById: null,
              stageChangedByEmail: null,
              ...(handedOff ? { handedOffAt: qualifiedAt } : {}),
            }
          : {}),
      },
    }),
    // The lead has been greeted even when a person's change kept this turn's step from being saved.
    ...(thread.state === "greeting" && decision.state !== "greeting"
      ? [
          ctx.db.thread.updateMany({
            where: { id: threadId, state: "greeting" },
            data: { state: decision.state },
          }),
        ]
      : []),
    ...usageWrites(),
  );
  const txResults = await ctx.db.$transaction(txOps);

  // In the background: the next turn of this thread must not wait for HubSpot or push.
  if (crmAction) ctx.crm.schedule(threadId);
  const stageUpdate = txResults[stageUpdateIndex] as { count: number };
  const becameNeedsHuman = Boolean(needsHumanReason) && !thread.needsHuman;
  const handedOffApplied = handedOff && stageUpdate.count > 0;
  if (becameNeedsHuman) {
    ctx.push.enqueue({
      kind: "needs_human",
      companyId: company.id,
      threadId,
      leadLabel: leadLabelOf(thread),
      reason: needsHumanReason ?? null,
    });
  } else if (handedOffApplied) {
    ctx.push.enqueue({
      kind: "handed_off",
      companyId: company.id,
      threadId,
      leadLabel: leadLabelOf(thread),
      summary: decision.summary,
    });
  }
  return sendError ? "send_failed" : "replied";
}

/** One bot turn for a thread: answers every inbound message that has not been handled yet. */
export async function processThread(
  ctx: AppContext,
  threadId: string,
): Promise<TurnOutcome> {
  const leased = await withThreadLease(ctx, threadId, () =>
    runTurn(ctx, threadId),
  );
  return leased.claimed ? leased.result : "busy";
}
