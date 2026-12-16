import { parseCompanyConfig } from "../companies/company-config.js";
import { loadCompany } from "../companies/load-company.js";
import type { AppContext } from "../context.js";
import { findWhatsappTemplate } from "../features/whatsapp-connection/list-whatsapp-templates.service.js";
import type { WhatsAppTemplate } from "../integrations/whatsapp/templates.js";
import { reportError, withBackgroundTrace } from "../lib/monitoring.js";
import { crmRequest, MAX_CRM_ATTEMPTS, syncWithCrmLease } from "./crm-sync.js";
import { runFollowUpTurn } from "./follow-up.js";
import {
  isPostWindowTemplateEligible,
  isWithinSendingWindow,
  POST_WINDOW_CATCHUP_HOURS,
  POST_WINDOW_FOLLOW_UP_MAX_COUNT,
  runPostWindowFollowUp,
} from "./post-window-follow-up.js";
import { REPLY_WINDOW_MS } from "./reply-window.js";

const SWEEP_EVERY_MS = 30_000;
const HOUR_MS = 60 * 60 * 1000;
const FOLLOW_UP_WINDOW_MARGIN_MS = 30 * 60 * 1000;

/**
 * Transitions qualifying threads where the lead has stayed silent after the last outbound message
 * past the company's configured `inactivity.noResponseHours` threshold into `no_response`.
 */
export async function sweepNoResponse(ctx: AppContext): Promise<number> {
  const now = ctx.now();
  const companies = await ctx.db.company.findMany({
    where: { archivedAt: null },
    select: { id: true, name: true, config: true, hubspotEnabled: true },
  });
  let marked = 0;
  for (const company of companies) {
    const config = parseCompanyConfig(company.config, company.name);
    const hours = config.inactivity.noResponseHours;
    if (hours === null) continue;
    const cutoff = new Date(now.getTime() - hours * HOUR_MS);
    const candidates = await ctx.db.thread.findMany({
      where: {
        companyId: company.id,
        stage: "qualifying",
        paused: false,
        needsHuman: false,
        lastMessageAt: { lte: cutoff },
        OR: [{ processingUntil: null }, { processingUntil: { lt: now } }],
        messages: { none: { direction: "inbound", handledAt: null } },
      },
      select: {
        id: true,
        lastInboundAt: true,
        lastMessageAt: true,
        stageChangedAt: true,
        messages: {
          orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
          take: 1,
          select: { direction: true },
        },
      },
      orderBy: { lastMessageAt: "asc" },
      take: 100,
    });
    for (const thread of candidates) {
      if (!thread.lastMessageAt) continue;
      // Only mark silent threads where the assistant/company spoke last (waiting on lead).
      if (thread.messages[0]?.direction !== "outbound") {
        continue;
      }
      const updated = await ctx.db.thread.updateMany({
        where: {
          id: thread.id,
          stage: "qualifying",
          stageChangedAt: thread.stageChangedAt,
          lastMessageAt: thread.lastMessageAt,
          lastInboundAt: thread.lastInboundAt,
          paused: false,
          needsHuman: false,
          OR: [{ processingUntil: null }, { processingUntil: { lt: now } }],
        },
        data: {
          stage: "no_response",
          state: "closed",
          stageChangedAt: now,
          stageChangedById: null,
          stageChangedByEmail: null,
          handedOffAt: null,
          followUpAttempts: 0,
          followUpNextAttemptAt: null,
          ...(company.hubspotEnabled === true ? crmRequest("update") : {}),
        },
      });
      if (updated.count > 0) {
        marked += 1;
        if (company.hubspotEnabled === true) ctx.crm.schedule(thread.id);
      }
    }
  }
  return marked;
}

/**
 * Sends bot-generated contextual follow-ups within the 24-hour window for companies that enabled
 * `config.followUp.enabled`.
 */
export async function sweepFollowUps(ctx: AppContext): Promise<number> {
  const now = ctx.now();
  const companies = await ctx.db.company.findMany({
    where: { archivedAt: null, assistantPaused: false },
    select: { id: true, name: true, config: true },
  });
  let sent = 0;
  for (const company of companies) {
    const config = parseCompanyConfig(company.config, company.name);
    if (!config.followUp.enabled) continue;
    const delayCutoff = new Date(
      now.getTime() - config.followUp.delayHours * HOUR_MS,
    );
    const windowCutoff = new Date(
      now.getTime() - (REPLY_WINDOW_MS - FOLLOW_UP_WINDOW_MARGIN_MS),
    );
    const candidates = await ctx.db.thread.findMany({
      where: {
        companyId: company.id,
        stage: "qualifying",
        paused: false,
        needsHuman: false,
        followUpCount: { lt: config.followUp.maxCount },
        lastInboundAt: { gt: windowCutoff },
        lastMessageAt: { lte: delayCutoff },
        AND: [
          {
            OR: [
              { lastFollowUpAt: null },
              { lastFollowUpAt: { lte: delayCutoff } },
            ],
          },
          {
            OR: [
              { followUpNextAttemptAt: null },
              { followUpNextAttemptAt: { lte: now } },
            ],
          },
        ],
      },
      select: {
        id: true,
        lastInboundAt: true,
        lastMessageAt: true,
        lastFollowUpAt: true,
        messages: {
          orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
          take: 1,
          select: { direction: true },
        },
      },
      orderBy: { lastMessageAt: "asc" },
      take: 25,
    });
    for (const thread of candidates) {
      if (ctx.replies.isBusy(thread.id)) continue;
      if (!thread.lastInboundAt || !thread.lastMessageAt) continue;
      if (thread.messages[0]?.direction !== "outbound") continue;
      const ref = thread.lastFollowUpAt ?? thread.lastMessageAt;
      if (ref > delayCutoff) continue;
      const outcome = await withBackgroundTrace(
        "conversation.follow_up",
        "task.follow_up",
        {
          "leadscope.thread_id": thread.id,
          "leadscope.company_id": company.id,
        },
        () => runFollowUpTurn(ctx, thread.id),
      );
      if (outcome === "sent") sent += 1;
    }
  }
  return sent;
}

/** After the template could not be read or used, wait this long before asking Kapso again. */
const POST_WINDOW_TEMPLATE_RECHECK_MS = 15 * 60 * 1000;
/** Per process: one backoff entry per company, keyed so changing credentials or template clears it. */
const postWindowTemplateRecheckAt = new WeakMap<
  AppContext,
  Map<string, { key: string; until: number }>
>();

/**
 * Sends the approved template follow-up past WhatsApp's 24-hour window for companies that enabled
 * `config.postWindowFollowUp`. Kapso is asked for the template at most once per company per tick,
 * and only inside the sending hours when a thread is due.
 */
export async function sweepPostWindowFollowUps(
  ctx: AppContext,
): Promise<number> {
  const now = ctx.now();
  let recheckAt = postWindowTemplateRecheckAt.get(ctx);
  if (!recheckAt) {
    recheckAt = new Map();
    postWindowTemplateRecheckAt.set(ctx, recheckAt);
  }
  const companies = await ctx.db.company.findMany({
    where: { archivedAt: null, assistantPaused: false },
    select: {
      id: true,
      name: true,
      config: true,
      whatsappPhoneNumberId: true,
      updatedAt: true,
    },
  });
  let sent = 0;
  for (const row of companies) {
    const config = parseCompanyConfig(row.config, row.name);
    const settings = config.postWindowFollowUp;
    if (!settings.enabled || !settings.template) continue;
    if (
      !isWithinSendingWindow(
        now,
        config.timezone,
        settings.sendStartHour,
        settings.sendEndHour,
      )
    ) {
      continue;
    }
    const cacheKey = `${row.whatsappPhoneNumberId ?? ""}:${row.updatedAt.getTime()}:${settings.template.name}:${settings.template.language}`;
    const cached = recheckAt.get(row.id);
    if (cached && cached.key === cacheKey && cached.until > now.getTime()) {
      continue;
    }

    const candidates = await ctx.db.thread.findMany({
      where: {
        companyId: row.id,
        paused: false,
        needsHuman: false,
        postWindowFollowUpCount: { lt: POST_WINDOW_FOLLOW_UP_MAX_COUNT },
        lastInboundAt: { lte: new Date(now.getTime() - REPLY_WINDOW_MS) },
        lastMessageAt: {
          gte: new Date(
            now.getTime() -
              (settings.delayHours + POST_WINDOW_CATCHUP_HOURS) * HOUR_MS,
          ),
          lte: new Date(now.getTime() - settings.delayHours * HOUR_MS),
        },
        messages: { none: { direction: "inbound", handledAt: null } },
        AND: [
          {
            OR: [
              { stage: "qualifying" },
              {
                stage: "no_response",
                stageChangedByEmail: null,
                stageChangedById: null,
              },
            ],
          },
          {
            OR: [
              { postWindowFollowUpNextAttemptAt: null },
              { postWindowFollowUpNextAttemptAt: { lte: now } },
            ],
          },
        ],
      },
      select: {
        id: true,
        messages: {
          orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
          take: 1,
          select: { direction: true },
        },
      },
      orderBy: { lastMessageAt: "asc" },
      take: 25,
    });
    const due = candidates.filter(
      (thread) =>
        thread.messages[0]?.direction === "outbound" &&
        !ctx.replies.isBusy(thread.id),
    );
    if (due.length === 0) continue;

    let template: WhatsAppTemplate | null;
    try {
      const fullCompany = await ctx.db.company.findUnique({
        where: { id: row.id },
      });
      if (!fullCompany || fullCompany.archivedAt || fullCompany.assistantPaused)
        continue;
      const company = loadCompany(fullCompany, ctx.encryptionKey);
      template = await findWhatsappTemplate(ctx, company, {
        name: settings.template.name,
        language: settings.template.language,
      });
    } catch (error) {
      ctx.logger.warn(
        { err: error, companyId: row.id, template: settings.template.name },
        "post-24h follow-up: could not read the template from WhatsApp",
      );
      recheckAt.set(row.id, {
        key: cacheKey,
        until: now.getTime() + POST_WINDOW_TEMPLATE_RECHECK_MS,
      });
      continue;
    }
    if (!template || !isPostWindowTemplateEligible(template)) {
      ctx.logger.warn(
        { companyId: row.id, template: settings.template.name },
        "post-24h follow-up: template is not approved or cannot be sent automatically",
      );
      recheckAt.set(row.id, {
        key: cacheKey,
        until: now.getTime() + POST_WINDOW_TEMPLATE_RECHECK_MS,
      });
      continue;
    }
    recheckAt.delete(row.id);

    for (const thread of due) {
      const outcome = await withBackgroundTrace(
        "conversation.post_window_follow_up",
        "task.post_window_follow_up",
        {
          "leadscope.thread_id": thread.id,
          "leadscope.company_id": row.id,
        },
        () => runPostWindowFollowUp(ctx, thread.id, template),
      );
      if (outcome === "sent") sent += 1;
    }
  }
  return sent;
}

/**
 * Picks up work the in-memory scheduler does not know about: messages that arrived just before a
 * restart, turns a crashed process left behind, CRM writes that failed and are due again,
 * contextual follow-ups within 24 h, inactive qualifying threads that become `no_response`, and
 * the approved template follow-up once the 24-hour window has closed.
 */
export async function sweepOnce(ctx: AppContext): Promise<{
  scheduled: number;
  crmRetried: number;
  followUpsSent: number;
  markedNoResponse: number;
  postWindowFollowUpsSent: number;
}> {
  const now = ctx.now();
  const settledBefore = new Date(
    now.getTime() - ctx.env.REPLY_DEBOUNCE_MS - 5_000,
  );

  const unanswered = await ctx.db.message.findMany({
    where: {
      direction: "inbound",
      handledAt: null,
      createdAt: { lt: settledBefore },
      company: { assistantPaused: false, archivedAt: null },
    },
    select: { threadId: true },
    distinct: ["threadId"],
    take: 100,
  });
  let scheduled = 0;
  for (const { threadId } of unanswered) {
    if (ctx.replies.isBusy(threadId)) continue;
    ctx.replies.schedule(threadId);
    scheduled += 1;
  }

  const dueCrm = await ctx.db.thread.findMany({
    where: {
      crmPendingAction: { not: null },
      crmAttempts: { lt: MAX_CRM_ATTEMPTS },
      company: { hubspotEnabled: true },
      AND: [
        {
          OR: [{ crmNextAttemptAt: null }, { crmNextAttemptAt: { lte: now } }],
        },
        // A lease left by a crashed process expires; a live one means a write is running right now.
        { OR: [{ crmLeaseUntil: null }, { crmLeaseUntil: { lt: now } }] },
      ],
    },
    select: { id: true },
    take: 50,
  });
  for (const { id } of dueCrm) {
    if (ctx.crm.isBusy(id)) continue;
    await withBackgroundTrace(
      "crm.sync",
      "task.crm",
      { "leadscope.thread_id": id },
      () => syncWithCrmLease(ctx, id),
    );
  }

  const followUpsSent = await sweepFollowUps(ctx);
  const markedNoResponse = await sweepNoResponse(ctx);
  const postWindowFollowUpsSent = await sweepPostWindowFollowUps(ctx);
  return {
    scheduled,
    crmRetried: dueCrm.length,
    followUpsSent,
    markedNoResponse,
    postWindowFollowUpsSent,
  };
}

export function startSweeper(ctx: AppContext): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await sweepOnce(ctx);
    } catch (error) {
      ctx.logger.error({ err: error }, "sweep failed");
      reportError(error, { job: "sweeper" });
    } finally {
      running = false;
    }
  };
  void tick();
  const interval = setInterval(() => void tick(), SWEEP_EVERY_MS);
  return () => clearInterval(interval);
}
