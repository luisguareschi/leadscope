import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reportErrorMock = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/monitoring.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/monitoring.js")>()),
  reportError: reportErrorMock,
}));

import { createApp } from "../../src/app.js";
import {
  parseCompanyConfig,
  type CompanyConfigInput,
} from "../../src/companies/company-config.js";
import {
  recordInboundMessage,
  recordOutboundEcho,
} from "../../src/conversation/inbound.js";
import {
  isWithinSendingWindow,
  nextSendingInstant,
  POST_WINDOW_CATCHUP_HOURS,
  resolvePostWindowTemplateParams,
  runPostWindowFollowUp,
} from "../../src/conversation/post-window-follow-up.js";
import { processThread } from "../../src/conversation/process-thread.js";
import { sweepOnce } from "../../src/conversation/sweeper.js";
import type { Prisma } from "../../src/generated/prisma/client.js";
import {
  ChannelError,
  FakeChannel,
} from "../../src/integrations/whatsapp/channel.js";
import { createKapsoChannel } from "../../src/integrations/whatsapp/kapso/kapso-channel.js";
import {
  FAKE_WHATSAPP_TEMPLATES,
  type WhatsAppTemplate,
} from "../../src/integrations/whatsapp/templates.js";
import {
  baseConfig,
  createCompany,
  createTestContext,
  inbound,
  resetDb,
  settle,
  testDb,
  type TestContext,
} from "../support/harness.js";
import { TEST_KAPSO_WEBHOOK_SECRET } from "../support/test-env.js";

const db = testDb();
const MIN_MS = 60 * 1000;
const HOUR_MS = 60 * MIN_MS;
const asAna = { Authorization: "Bearer dev:ana@altamira.uy" };

/** 12:00 in Montevideo (UTC-3), inside the default 9–20 sending hours. */
const NOON_MONTEVIDEO = new Date("2026-12-16T15:00:00Z");

let now: Date;
let ctx: TestContext;
let app: ReturnType<typeof createApp>;
let companyId: string;
let phoneNumberId: string;
let phoneCounter = 0;

type PostWindowInput = NonNullable<CompanyConfigInput["postWindowFollowUp"]>;

function postWindow(overrides: Partial<PostWindowInput> = {}): PostWindowInput {
  return {
    enabled: true,
    delayHours: 48,
    sendStartHour: 9,
    sendEndHour: 20,
    template: {
      name: "retomar_conversacion",
      language: "es",
      bodyPreview: "¡Hola! Te escribimos para retomar tu consulta.",
      leadNameFallback: "",
    },
    ...overrides,
  };
}

function companyConfig(
  overrides: Partial<CompanyConfigInput> = {},
): Partial<CompanyConfigInput> {
  return {
    ...baseConfig,
    inactivity: { noResponseHours: null },
    postWindowFollowUp: postWindow(),
    ...overrides,
  };
}

async function updateConfig(
  id: string,
  overrides: Partial<CompanyConfigInput>,
): Promise<void> {
  await db.company.update({
    where: { id },
    data: { config: parseCompanyConfig(companyConfig(overrides)) },
  });
}

/**
 * A lead who wrote, got the assistant's answer, and has been silent for `hoursAgo` hours.
 * `data` overrides any thread column.
 */
async function silentThread(
  options: {
    hoursAgo?: number;
    company?: string;
    data?: Partial<Prisma.ThreadUncheckedCreateInput>;
  } = {},
) {
  phoneCounter += 1;
  const digits = `598991${String(phoneCounter).padStart(5, "0")}`;
  const at = new Date(now.getTime() - (options.hoursAgo ?? 49) * HOUR_MS);
  const thread = await db.thread.create({
    data: {
      companyId: options.company ?? companyId,
      phone: `+${digits}`,
      waId: digits,
      name: "Ana Pérez",
      state: "qualify",
      stage: "qualifying",
      lastInboundAt: at,
      lastMessageAt: at,
      ...options.data,
    },
  });
  await db.message.createMany({
    data: [
      {
        companyId: thread.companyId,
        threadId: thread.id,
        direction: "inbound",
        type: "text",
        body: "Hola, quiero info",
        handledAt: at,
        sentAt: new Date(at.getTime() - MIN_MS),
      },
      {
        companyId: thread.companyId,
        threadId: thread.id,
        direction: "outbound",
        type: "text",
        body: "¡Hola! ¿Qué estás buscando?",
        status: "sent",
        sentAt: at,
      },
    ],
  });
  return thread;
}

function setup(
  options: { channel?: FakeChannel; kapsoFetch?: typeof fetch } = {},
) {
  ctx = createTestContext({
    now: () => now,
    integrations: {
      ...(options.channel ? { channelFor: () => options.channel! } : {}),
      ...(options.kapsoFetch ? { kapsoFetch: options.kapsoFetch } : {}),
    },
  });
  app = createApp(ctx);
}

const sentTemplates = () =>
  ctx.integrations.fakes.channel.sent.filter(
    (sent) => sent.kind === "template",
  );

beforeEach(async () => {
  await resetDb();
  reportErrorMock.mockClear();
  now = NOON_MONTEVIDEO;
  const company = await createCompany(db, {
    slug: "altamira",
    name: "Altamira",
    config: companyConfig(),
  });
  companyId = company.id;
  phoneNumberId = company.whatsappPhoneNumberId!;
  await db.operator.create({ data: { email: "ana@altamira.uy", companyId } });
  setup();
});

// HubSpot writes run in the background: finish them before the next test truncates the tables.
afterEach(() => settle(ctx));

describe("post-24h template follow-up helpers", () => {
  it("reads the sending hours in the company's timezone, as [start, end)", () => {
    // 15:00 UTC is 12:00 in Montevideo and 16:00 in Madrid.
    expect(
      isWithinSendingWindow(NOON_MONTEVIDEO, "America/Montevideo", 9, 20),
    ).toBe(true);
    expect(
      isWithinSendingWindow(NOON_MONTEVIDEO, "America/Montevideo", 12, 13),
    ).toBe(true);
    expect(
      isWithinSendingWindow(NOON_MONTEVIDEO, "America/Montevideo", 9, 12),
    ).toBe(false);
    expect(isWithinSendingWindow(NOON_MONTEVIDEO, "Europe/Madrid", 9, 16)).toBe(
      false,
    );
    expect(isWithinSendingWindow(NOON_MONTEVIDEO, "Europe/Madrid", 0, 24)).toBe(
      true,
    );
    expect(isWithinSendingWindow(NOON_MONTEVIDEO, "Marte/Olympus", 0, 24)).toBe(
      false,
    );

    // Local midnight boundaries (00:00 in Montevideo = 03:00Z).
    const midnightMontevideo = new Date("2026-12-16T03:00:00Z");
    expect(
      isWithinSendingWindow(midnightMontevideo, "America/Montevideo", 0, 1),
    ).toBe(true);
    expect(
      isWithinSendingWindow(midnightMontevideo, "America/Montevideo", 23, 24),
    ).toBe(false);
    expect(
      isWithinSendingWindow(
        new Date("2026-12-16T02:30:00Z"),
        "America/Montevideo",
        23,
        24,
      ),
    ).toBe(true);

    // Next sending instant across DST spring-forward and fall-back in America/New_York.
    // Spring-forward: 2026-03-08 jumps 02:00 EST -> 03:00 EDT.
    expect(
      nextSendingInstant(
        new Date("2026-03-08T01:05:00Z"), // 20:05 EST on Mar 7
        "America/New_York",
        9,
        20,
      ),
    ).toEqual(new Date("2026-03-08T13:00:00Z")); // 09:00 EDT on Mar 8
    // Non-existent 02:00 hour on spring-forward day lands at 03:00 EDT when [2, 5).
    expect(
      nextSendingInstant(
        new Date("2026-03-08T06:30:00Z"), // 01:30 EST on Mar 8
        "America/New_York",
        2,
        5,
      ),
    ).toEqual(new Date("2026-03-08T07:00:00Z")); // 03:00 EDT on Mar 8
    // Fall-back: 2026-11-01 repeats 01:00; 09:00 is EST (UTC-5 = 14:00Z).
    expect(
      nextSendingInstant(
        new Date("2026-11-01T00:05:00Z"), // 20:05 EDT on Oct 31
        "America/New_York",
        9,
        20,
      ),
    ).toEqual(new Date("2026-11-01T14:00:00Z"));
  });

  it("fills one variable with the lead's name or the fallback, and refuses anything else", () => {
    const [twoVariables, noVariables, oneVariable] =
      FAKE_WHATSAPP_TEMPLATES as [
        WhatsAppTemplate,
        WhatsAppTemplate,
        WhatsAppTemplate,
      ];
    expect(resolvePostWindowTemplateParams(noVariables, "Ana", "")).toEqual({
      ok: true,
      bodyParameters: undefined,
      body: noVariables.bodyText,
    });
    expect(
      resolvePostWindowTemplateParams(oneVariable, "  Ana\nPérez ", "cliente"),
    ).toMatchObject({ ok: true, bodyParameters: [{ text: "Ana Pérez" }] });
    const fallback = resolvePostWindowTemplateParams(
      oneVariable,
      null,
      " cliente ",
    );
    expect(fallback).toMatchObject({
      ok: true,
      bodyParameters: [{ text: "cliente" }],
    });
    expect(fallback.ok && fallback.body).toContain(
      "Hola cliente, tenemos novedades",
    );
    expect(resolvePostWindowTemplateParams(oneVariable, "   ", "")).toEqual({
      ok: false,
      reason: "missing_variable_value",
    });
    const named: WhatsAppTemplate = {
      ...oneVariable,
      bodyText: "Hola {{nombre}}, ¿seguimos?",
      variables: [{ key: "nombre", named: true, example: "Ana" }],
    };
    expect(resolvePostWindowTemplateParams(named, "Ana", "")).toMatchObject({
      ok: true,
      bodyParameters: [{ text: "Ana", parameterName: "nombre" }],
      body: "Novedades para ti\n\nHola Ana, ¿seguimos?\n\nResponde a este mensaje para continuar.",
    });
    for (const ineligible of [
      twoVariables,
      { ...noVariables, status: "PAUSED" },
      { ...noVariables, unsupportedReason: "Lleva una imagen." },
    ]) {
      expect(resolvePostWindowTemplateParams(ineligible, "Ana", "x")).toEqual({
        ok: false,
        reason: "template_ineligible",
      });
    }
  });
});

describe("post-24h template follow-up (LUI-55)", () => {
  it("sends one approved template after delayHours, keeps the stage and the assistant on, and sends one per silence", async () => {
    const due = await silentThread({ hoursAgo: 49 });
    const notYet = await silentThread({ hoursAgo: 47 });

    const first = await sweepOnce(ctx);
    expect(first.postWindowFollowUpsSent).toBe(1);
    expect(sentTemplates()).toEqual([
      expect.objectContaining({ to: due.waId, body: "retomar_conversacion" }),
    ]);
    expect(sentTemplates()[0]).not.toHaveProperty("parameters");

    const message = await db.message.findFirstOrThrow({
      where: { threadId: due.id, type: "template" },
    });
    expect(message).toMatchObject({
      direction: "outbound",
      status: "sent",
      error: null,
      sentByEmail: null,
      sentById: null,
      body: FAKE_WHATSAPP_TEMPLATES[1]!.bodyText,
      sentAt: now,
    });
    const after = await db.thread.findUniqueOrThrow({ where: { id: due.id } });
    expect(after).toMatchObject({
      stage: "qualifying",
      paused: false,
      needsHuman: false,
      postWindowFollowUpCount: 1,
      lastPostWindowFollowUpAt: now,
      postWindowFollowUpAttempts: 0,
      postWindowFollowUpNextAttemptAt: null,
      lastMessageAt: now,
      lastMessagePreview: `[Plantilla] ${FAKE_WHATSAPP_TEMPLATES[1]!.bodyText}`,
    });

    // Three hours later the second lead is due; the first never gets another one.
    now = new Date(now.getTime() + 3 * HOUR_MS);
    const second = await sweepOnce(ctx);
    expect(second.postWindowFollowUpsSent).toBe(1);
    expect(sentTemplates().map((sent) => sent.to)).toEqual([
      due.waId,
      notYet.waId,
    ]);
    now = new Date(now.getTime() + 60 * HOUR_MS);
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(0);
    expect(sentTemplates()).toHaveLength(2);
  });

  it("fills a 1-variable template with the lead's name, or the fallback, and never retries a lead it cannot fill", async () => {
    await updateConfig(companyId, {
      postWindowFollowUp: postWindow({
        template: {
          name: "seguimiento_consulta",
          language: "es",
          bodyPreview: "Hola {{1}}, tenemos novedades…",
          leadNameFallback: "cliente",
        },
      }),
    });
    const named = await silentThread();
    const nameless = await silentThread({ data: { name: null } });

    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(2);
    const byRecipient = new Map(sentTemplates().map((sent) => [sent.to, sent]));
    expect(byRecipient.get(named.waId!)).toMatchObject({
      body: "seguimiento_consulta",
      parameters: [{ text: "Ana Pérez" }],
    });
    expect(byRecipient.get(nameless.waId!)).toMatchObject({
      parameters: [{ text: "cliente" }],
    });
    const stored = await db.message.findFirstOrThrow({
      where: { threadId: nameless.id, type: "template" },
    });
    expect(stored.body).toBe(
      "Novedades para ti\n\nHola cliente, tenemos novedades sobre lo que consultaste. ¿Te gustaría que un asesor te contacte?\n\nResponde a este mensaje para continuar.",
    );

    // Without a fallback, a lead with no name is skipped for this silence instead of looping.
    await updateConfig(companyId, {
      postWindowFollowUp: postWindow({
        template: {
          name: "seguimiento_consulta",
          language: "es",
          bodyPreview: "",
          leadNameFallback: "",
        },
      }),
    });
    const unfillable = await silentThread({ data: { name: null } });
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(0);
    expect(sentTemplates()).toHaveLength(2);
    const skipped = await db.thread.findUniqueOrThrow({
      where: { id: unfillable.id },
    });
    expect(skipped.postWindowFollowUpCount).toBe(1);
    expect(skipped.lastPostWindowFollowUpAt).toBeNull();
    expect(
      await db.message.count({
        where: { threadId: unfillable.id, type: "template" },
      }),
    ).toBe(0);

    // Filling the lead's name rescues an unfillable thread without touching already-sent ones.
    await request(app)
      .patch(`/internal/threads/${unfillable.id}`)
      .set(asAna)
      .send({ name: "Lucía" })
      .expect(200);
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(1);
    expect(sentTemplates().at(-1)).toMatchObject({
      to: unfillable.waId,
      parameters: [{ text: "Lucía" }],
    });

    // Adding a fallback via Settings also rescues unfillable threads.
    const unfillableTwo = await silentThread({ data: { name: null } });
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(0);
    const settingsRes = await request(app)
      .get("/internal/settings")
      .set(asAna)
      .expect(200);
    await request(app)
      .put("/internal/settings/config")
      .set(asAna)
      .send({
        ...settingsRes.body.config,
        postWindowFollowUp: {
          ...settingsRes.body.config.postWindowFollowUp,
          template: {
            ...settingsRes.body.config.postWindowFollowUp.template,
            leadNameFallback: "amigo",
          },
        },
      })
      .expect(200);
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(1);
    expect(sentTemplates().at(-1)).toMatchObject({
      to: unfillableTwo.waId,
      parameters: [{ text: "amigo" }],
    });
  });

  it("only sends inside the company's sending hours, and catches up when they open", async () => {
    await updateConfig(companyId, {
      timezone: "Europe/Madrid",
      postWindowFollowUp: postWindow({ sendStartHour: 9, sendEndHour: 20 }),
    });
    // 19:00 UTC: 20:00 in Madrid (closed, the end hour is excluded), 16:00 in Montevideo.
    now = new Date("2026-12-16T19:00:00Z");
    const thread = await silentThread({ hoursAgo: 50 });
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(0);
    // 03:00 in Madrid.
    now = new Date("2026-12-17T02:00:00Z");
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(0);
    // 09:00 in Madrid: the sending hours open.
    now = new Date("2026-12-17T08:00:00Z");
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(1);
    expect(sentTemplates()).toEqual([
      expect.objectContaining({ to: thread.waId }),
    ]);
  });

  it("follows up Calificando and the assistant's own Sin respuesta only, and skips every other case", async () => {
    const qualifying = await silentThread();
    const autoNoResponse = await silentThread({
      data: { stage: "no_response", state: "closed", stageChangedAt: now },
    });
    await silentThread({
      data: {
        phone: null,
        waId: null,
        bsuid: "UY.1602439504987482",
        username: "ana.p",
      },
    });
    const skipped = await Promise.all([
      silentThread({
        data: {
          stage: "no_response",
          state: "closed",
          stageChangedByEmail: "ana@altamira.uy",
        },
      }),
      silentThread({ data: { stage: "to_contact", state: "answer" } }),
      silentThread({ data: { stage: "contacted", state: "answer" } }),
      silentThread({ data: { stage: "visita_agendada", state: "answer" } }),
      silentThread({ data: { stage: "not_interested", state: "closed" } }),
      silentThread({ data: { stage: "disqualified", state: "closed" } }),
      silentThread({ data: { paused: true } }),
      silentThread({ data: { needsHuman: true } }),
      // A form lead who never wrote.
      silentThread({ data: { lastInboundAt: null } }),
      // Still inside the free 24-hour window.
      silentThread({
        data: { lastInboundAt: new Date(now.getTime() - 23 * HOUR_MS) },
      }),
      // Too old: enabling the feature never writes to historical threads.
      silentThread({ hoursAgo: 48 + POST_WINDOW_CATCHUP_HOURS + 1 }),
    ]);
    const leadWroteLast = await silentThread();
    await db.message.create({
      data: {
        companyId,
        threadId: leadWroteLast.id,
        direction: "inbound",
        type: "text",
        body: "Gracias",
        handledAt: leadWroteLast.lastMessageAt,
        sentAt: new Date(leadWroteLast.lastMessageAt!.getTime() + MIN_MS),
      },
    });

    const paused = await createCompany(db, {
      slug: "pausada",
      config: companyConfig(),
    });
    await db.company.update({
      where: { id: paused.id },
      data: { assistantPaused: true },
    });
    const archived = await createCompany(db, {
      slug: "archivada",
      config: companyConfig(),
    });
    await db.company.update({
      where: { id: archived.id },
      data: { archivedAt: now },
    });
    const otherCompanies = [
      await silentThread({ company: paused.id }),
      await silentThread({ company: archived.id }),
    ];

    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(3);
    expect(sentTemplates()).toHaveLength(3);
    expect(sentTemplates()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ to: qualifying.waId }),
        expect.objectContaining({ to: autoNoResponse.waId }),
        expect.objectContaining({
          to: "UY.1602439504987482",
          recipient: "UY.1602439504987482",
        }),
      ]),
    );
    expect(
      (await db.thread.findUniqueOrThrow({ where: { id: autoNoResponse.id } }))
        .stage,
    ).toBe("no_response");

    for (const thread of [...skipped, leadWroteLast, ...otherCompanies]) {
      expect(await runPostWindowFollowUp(ctx, thread.id)).toBe("skipped");
    }
    expect(sentTemplates()).toHaveLength(3);
  });

  it("starts a new cycle when the lead replies: the assistant answers, Sin respuesta returns to Calificando, and a later silence gets a new template", async () => {
    await updateConfig(companyId, { inactivity: { noResponseHours: 24 } });
    ctx.llm.push({ reply: "¡Hola! ¿Qué estás buscando?" });
    const recorded = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, { body: "Hola", sentAt: now }),
    );
    if (recorded.status !== "recorded") throw new Error(recorded.status);
    await processThread(ctx, recorded.threadId);
    const threadId = recorded.threadId;

    now = new Date(now.getTime() + 25 * HOUR_MS);
    const silent = await sweepOnce(ctx);
    expect(silent).toMatchObject({
      markedNoResponse: 1,
      postWindowFollowUpsSent: 0,
    });

    now = new Date(NOON_MONTEVIDEO.getTime() + 49 * HOUR_MS);
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(1);
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: threadId } }),
    ).toMatchObject({
      stage: "no_response",
      postWindowFollowUpCount: 1,
    });

    // The lead answers the template.
    now = new Date(now.getTime() + HOUR_MS);
    await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, { body: "Sí, sigo interesada", sentAt: now }),
    );
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: threadId } }),
    ).toMatchObject({
      postWindowFollowUpCount: 0,
      lastPostWindowFollowUpAt: null,
      postWindowFollowUpAttempts: 0,
      postWindowFollowUpNextAttemptAt: null,
    });
    ctx.llm.push({ reply: "¡Qué bueno! ¿Qué presupuesto manejas?" });
    await processThread(ctx, threadId);
    const revived = await db.thread.findUniqueOrThrow({
      where: { id: threadId },
    });
    expect(revived).toMatchObject({
      stage: "qualifying",
      state: "qualify",
      paused: false,
    });
    // The model sees the template as what the assistant last said.
    const turn = ctx.llm.calls.at(-1)!;
    expect(JSON.stringify(turn.messages)).toContain(
      "Te escribimos para retomar tu consulta",
    );
    expect(ctx.integrations.fakes.channel.sent.at(-1)).toMatchObject({
      kind: "text",
      body: "¡Qué bueno! ¿Qué presupuesto manejas?",
    });

    // A new silence: Sin respuesta again, then a second template.
    const replyAt = now;
    now = new Date(replyAt.getTime() + 25 * HOUR_MS);
    expect((await sweepOnce(ctx)).markedNoResponse).toBe(1);
    now = new Date(replyAt.getTime() + 49 * HOUR_MS);
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(1);
    expect(sentTemplates()).toHaveLength(2);
  });

  it("queues a HubSpot write and bills the template in Métricas", async () => {
    const thread = await silentThread();
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(1);
    await settle(ctx);
    const synced = await db.thread.findUniqueOrThrow({
      where: { id: thread.id },
    });
    expect(synced.crmPendingAction).toBeNull();
    expect(synced.crmSyncedAt).toEqual(now);
    const [contact] = [...ctx.integrations.fakes.crm.contacts.values()];
    expect(contact?.lead.summary).toContain(
      "Te escribimos para retomar tu consulta",
    );

    const metrics = await request(app)
      .get("/internal/metrics?from=2026-12-01&to=2026-12-31")
      .set(asAna)
      .expect(200);
    expect(metrics.body.spend.whatsapp.templates).toBe(1);
  });

  it("writes nothing to HubSpot when the company has it off", async () => {
    await db.company.update({
      where: { id: companyId },
      data: { hubspotEnabled: false },
    });
    const thread = await silentThread();
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(1);
    expect(
      (await db.thread.findUniqueOrThrow({ where: { id: thread.id } }))
        .crmPendingAction,
    ).toBeNull();
  });
});

describe("post-24h template follow-up failures", () => {
  function failingChannel() {
    const channel = new FakeChannel();
    const send = channel.sendTemplate.bind(channel);
    const state = { error: null as Error | null, attempts: 0 };
    channel.sendTemplate = async (input) => {
      state.attempts += 1;
      if (state.error) throw state.error;
      return send(input);
    };
    setup({ channel });
    return { channel, state };
  }
  const transient = () =>
    new ChannelError("(#131000) Something went wrong", 131000, 500);

  it("defers on a transient WhatsApp error and sends once WhatsApp recovers", async () => {
    const { channel, state } = failingChannel();
    const thread = await silentThread();
    state.error = transient();

    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(0);
    const deferred = await db.thread.findUniqueOrThrow({
      where: { id: thread.id },
    });
    expect(deferred).toMatchObject({
      postWindowFollowUpCount: 0,
      postWindowFollowUpAttempts: 1,
      postWindowFollowUpNextAttemptAt: new Date(now.getTime() + 5 * MIN_MS),
    });
    expect(
      await db.message.count({
        where: { threadId: thread.id, status: "failed" },
      }),
    ).toBe(0);
    expect(reportErrorMock).not.toHaveBeenCalled();

    // Still backing off: no new attempt.
    now = new Date(now.getTime() + 30_000);
    await sweepOnce(ctx);
    expect(state.attempts).toBe(1);

    state.error = null;
    now = new Date(now.getTime() + 5 * MIN_MS);
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(1);
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({
      postWindowFollowUpCount: 1,
      postWindowFollowUpAttempts: 0,
      postWindowFollowUpNextAttemptAt: null,
    });
    expect(channel.sent).toHaveLength(1);
    expect(
      await db.message.count({
        where: { threadId: thread.id, status: "failed" },
      }),
    ).toBe(0);
    expect(reportErrorMock).not.toHaveBeenCalled();
  });

  it("records one failed template and reports it once retries run out, at once on a permanent error, or when a retry would miss the catch-up window", async () => {
    const { state } = failingChannel();
    const thread = await silentThread();
    state.error = transient();

    await sweepOnce(ctx);
    for (const backoff of [5, 15, 60]) {
      now = new Date(now.getTime() + backoff * MIN_MS);
      await sweepOnce(ctx);
    }
    expect(state.attempts).toBe(4);
    const failed = await db.thread.findUniqueOrThrow({
      where: { id: thread.id },
    });
    expect(failed).toMatchObject({
      postWindowFollowUpCount: 1,
      postWindowFollowUpAttempts: 0,
      postWindowFollowUpNextAttemptAt: null,
    });
    expect(
      await db.message.findMany({
        where: { threadId: thread.id, type: "template" },
        select: { status: true, error: true },
      }),
    ).toEqual([{ status: "failed", error: "(#131000) Something went wrong" }]);
    expect(reportErrorMock).toHaveBeenCalledTimes(1);
    expect(reportErrorMock).toHaveBeenCalledWith(state.error, {
      job: "whatsapp_post_window_follow_up",
      companyId,
      threadId: thread.id,
      attempts: 4,
    });
    now = new Date(now.getTime() + 2 * HOUR_MS);
    await sweepOnce(ctx);
    expect(state.attempts).toBe(4);

    // A permanent error is not retried.
    reportErrorMock.mockClear();
    state.error = new ChannelError(
      "(#132001) Template name does not exist",
      132001,
      400,
    );
    const permanent = await silentThread();
    await sweepOnce(ctx);
    expect(state.attempts).toBe(5);
    expect(
      await db.message.count({
        where: { threadId: permanent.id, status: "failed" },
      }),
    ).toBe(1);
    expect(reportErrorMock).toHaveBeenCalledTimes(1);

    // A transient error right before the catch-up window ends cannot wait 5 minutes.
    reportErrorMock.mockClear();
    state.error = transient();
    const lastChance = await silentThread({
      hoursAgo: 48 + POST_WINDOW_CATCHUP_HOURS - 2 / 60,
    });
    await sweepOnce(ctx);
    expect(
      await db.message.count({
        where: { threadId: lastChance.id, status: "failed" },
      }),
    ).toBe(1);
    expect(
      (await db.thread.findUniqueOrThrow({ where: { id: lastChance.id } }))
        .postWindowFollowUpNextAttemptAt,
    ).toBeNull();
    // A transient error right before sending hours close, when next opening misses catch-up,
    // records the failure and reports immediately instead of scheduling an unrunnable retry.
    reportErrorMock.mockClear();
    state.error = transient();
    // 19:56 Montevideo (22:56Z): window [9, 20) closes in 4m and opens at 09:00 next day (+13h).
    // At 115h silence (cutoff 120h), retryAt=20:01 is <120h but next open window is 128h > 120h.
    now = new Date("2026-12-16T22:56:00Z");
    const closingEdge = await silentThread({
      hoursAgo: 48 + POST_WINDOW_CATCHUP_HOURS - 5,
    });
    await sweepOnce(ctx);
    expect(
      await db.message.count({
        where: { threadId: closingEdge.id, status: "failed" },
      }),
    ).toBe(1);
    expect(
      (await db.thread.findUniqueOrThrow({ where: { id: closingEdge.id } }))
        .postWindowFollowUpNextAttemptAt,
    ).toBeNull();
    expect(reportErrorMock).toHaveBeenCalledTimes(1);
  });

  it("clears a pending retry when the lead replies, a person writes, a Business App echo arrives, or a person changes the stage", async () => {
    const pending = {
      postWindowFollowUpAttempts: 2,
      postWindowFollowUpNextAttemptAt: new Date(now.getTime() + 15 * MIN_MS),
    };
    const thread = await silentThread({ data: pending });

    await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        from: thread.waId!,
        body: "Hola de nuevo",
        sentAt: now,
      }),
    );
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({
      postWindowFollowUpAttempts: 0,
      postWindowFollowUpNextAttemptAt: null,
    });

    await db.thread.update({ where: { id: thread.id }, data: pending });
    await request(app)
      .post(`/internal/threads/${thread.id}/messages`)
      .set(asAna)
      .send({ body: "Hola, soy Ana del equipo." })
      .expect(201);
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({
      paused: true,
      postWindowFollowUpAttempts: 0,
      postWindowFollowUpNextAttemptAt: null,
    });

    await db.thread.update({ where: { id: thread.id }, data: pending });
    await recordOutboundEcho(ctx, {
      phoneNumberId,
      to: thread.waId!,
      bsuid: null,
      username: null,
      profileName: null,
      waMessageId: "wamid.echo.clear-retry",
      type: "text",
      body: "Hola desde el celular",
      sentAt: now,
    });
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({
      paused: true,
      postWindowFollowUpAttempts: 0,
      postWindowFollowUpNextAttemptAt: null,
    });

    await db.thread.update({ where: { id: thread.id }, data: pending });
    await request(app)
      .post(`/internal/threads/${thread.id}/stage`)
      .set(asAna)
      .send({ stage: "contacted" })
      .expect(200);
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({
      postWindowFollowUpAttempts: 0,
      postWindowFollowUpNextAttemptAt: null,
    });
  });

  it("preserves concurrent inbound replies and stage changes that land while sendTemplate is in flight", async () => {
    const channel = new FakeChannel();
    const realSend = channel.sendTemplate.bind(channel);
    let onSend: (() => Promise<void>) | null = null;
    channel.sendTemplate = async (input) => {
      if (onSend) await onSend();
      return realSend(input);
    };
    setup({ channel });

    // Case 1: lead replies during sendTemplate -> reset stands, newer preview stands, HubSpot queued.
    const replyRace = await silentThread();
    const replyAt = new Date(now.getTime() + 10_000);
    onSend = async () => {
      await recordInboundMessage(
        ctx,
        inbound(phoneNumberId, {
          from: replyRace.waId!,
          body: "Justo te iba a escribir",
          sentAt: replyAt,
        }),
      );
    };
    expect(await runPostWindowFollowUp(ctx, replyRace.id)).toBe("sent");
    const afterReplyRace = await db.thread.findUniqueOrThrow({
      where: { id: replyRace.id },
    });
    expect(afterReplyRace).toMatchObject({
      postWindowFollowUpCount: 0,
      lastMessageAt: replyAt,
      lastMessagePreview: "Justo te iba a escribir",
    });
    await settle(ctx);
    expect(
      (await db.thread.findUniqueOrThrow({ where: { id: replyRace.id } }))
        .crmSyncedAt,
    ).not.toBeNull();

    // Case 2: advisor changes stage during a transient send error -> retry is not re-armed.
    const stageRace = await silentThread();
    onSend = async () => {
      await request(app)
        .post(`/internal/threads/${stageRace.id}/stage`)
        .set(asAna)
        .send({ stage: "contacted" })
        .expect(200);
      throw transient();
    };
    expect(await runPostWindowFollowUp(ctx, stageRace.id)).toBe("failed");
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: stageRace.id } }),
    ).toMatchObject({
      stage: "contacted",
      postWindowFollowUpAttempts: 0,
      postWindowFollowUpNextAttemptAt: null,
    });
  });

  it("keeps sweeping remaining companies when one company has unreadable encrypted secrets", async () => {
    const broken = await createCompany(db, {
      slug: "rota",
      config: companyConfig(),
    });
    await db.company.update({
      where: { id: broken.id },
      data: { encryptedSecrets: "not-valid-ciphertext" },
    });
    await silentThread({ company: broken.id });
    const healthy = await silentThread({ company: companyId });

    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(1);
    expect(sentTemplates()).toEqual([
      expect.objectContaining({ to: healthy.waId }),
    ]);
  });

  it("skips cleanly when the template is missing, not approved, or has more than one variable", async () => {
    const thread = await silentThread();
    for (const name of ["no_existe", "recordatorio_cita"]) {
      await updateConfig(companyId, {
        postWindowFollowUp: postWindow({
          template: {
            name,
            language: "es",
            bodyPreview: "",
            leadNameFallback: "",
          },
        }),
      });
      expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(0);
      expect(await runPostWindowFollowUp(ctx, thread.id)).toBe("skipped");
    }
    expect(sentTemplates()).toHaveLength(0);
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({
      postWindowFollowUpCount: 0,
      postWindowFollowUpAttempts: 0,
    });
  });
});

describe("post-24h template follow-up with Kapso", () => {
  const META_TEMPLATES = [
    {
      name: "retomar_nombre",
      language: "es",
      status: "APPROVED",
      category: "MARKETING",
      parameter_format: "NAMED",
      components: [
        {
          type: "BODY",
          text: "Hola {{nombre}}, ¿seguimos con tu consulta?",
          example: {
            body_text_named_params: [{ param_name: "nombre", example: "Ana" }],
          },
        },
      ],
    },
  ];

  function kapsoApi(
    templates: () => unknown[] | Response = () => META_TEMPLATES,
  ) {
    let sends = 0;
    const calls = { templates: 0, sends: [] as unknown[] };
    const fetchImpl = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        if (
          url.pathname === "/platform/v1/whatsapp/phone_numbers/PNID-altamira"
        )
          return Response.json({ data: { business_account_id: "WABA-1" } });
        if (url.pathname === "/meta/whatsapp/v24.0/WABA-1/message_templates") {
          calls.templates += 1;
          const result = templates();
          return result instanceof Response
            ? result
            : Response.json({ data: result });
        }
        if (url.pathname === "/meta/whatsapp/v24.0/PNID-altamira/messages") {
          sends += 1;
          calls.sends.push(JSON.parse(String(init?.body)));
          return Response.json({ messages: [{ id: `wamid.kapso.${sends}` }] });
        }
        return Response.json({}, { status: 500 });
      },
    );
    return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
  }

  async function useKapso(api: ReturnType<typeof kapsoApi>) {
    await db.company.delete({ where: { id: companyId } });
    companyId = (
      await createCompany(db, {
        slug: "altamira",
        name: "Altamira",
        config: companyConfig({
          postWindowFollowUp: postWindow({
            template: {
              name: "retomar_nombre",
              language: "es",
              bodyPreview: "Hola {{nombre}}, ¿seguimos con tu consulta?",
              leadNameFallback: "",
            },
          }),
        }),
        secrets: {
          kapsoApiKey: "kapso-key",
          kapsoWebhookSecret: TEST_KAPSO_WEBHOOK_SECRET,
        },
      })
    ).id;
    await db.operator.create({ data: { email: "ana@altamira.uy", companyId } });
    ctx = createTestContext({
      now: () => now,
      integrations: {
        kapsoFetch: api.fetchImpl,
        channelFor: () =>
          createKapsoChannel({
            apiKey: "kapso-key",
            phoneNumberId: "PNID-altamira",
            fetchImpl: api.fetchImpl,
          }),
      },
    });
  }

  it("asks Kapso for the template once per company per tick, and not at all outside the sending hours or with nothing due", async () => {
    const api = kapsoApi();
    await useKapso(api);
    // Silent for 24 hours: not due yet.
    const first = await silentThread({ hoursAgo: 24 });
    const second = await silentThread({ hoursAgo: 24 });
    await sweepOnce(ctx);
    expect(api.calls.templates).toBe(0);

    // Due, but 20:30 in Montevideo.
    now = new Date("2026-12-17T23:30:00Z");
    await sweepOnce(ctx);
    expect(api.calls.templates).toBe(0);
    expect(api.calls.sends).toHaveLength(0);

    // 09:30 the next morning: both go out on a single template read.
    now = new Date("2026-12-18T12:30:00Z");
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(2);
    expect(api.calls.templates).toBe(1);
    expect(api.calls.sends).toHaveLength(2);
    expect(api.calls.sends[0]).toMatchObject({
      to: first.waId,
      type: "template",
      template: {
        name: "retomar_nombre",
        language: { code: "es" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "Ana Pérez", parameter_name: "nombre" },
            ],
          },
        ],
      },
    });
    expect(api.calls.sends[1]).toMatchObject({ to: second.waId });
    expect(
      await db.message.findFirstOrThrow({
        where: { threadId: first.id, type: "template" },
        select: { body: true, waMessageId: true },
      }),
    ).toEqual({
      body: "Hola Ana Pérez, ¿seguimos con tu consulta?",
      waMessageId: "wamid.kapso.1",
    });

    // Nothing left to send: no more reads.
    now = new Date(now.getTime() + 30_000);
    await sweepOnce(ctx);
    expect(api.calls.templates).toBe(1);
  });

  it("does not ask Kapso again for a while after the template was missing or Kapso failed", async () => {
    let response: () => unknown[] | Response = () => [
      { ...META_TEMPLATES[0], status: "PAUSED" },
    ];
    const api = kapsoApi(() => response());
    await useKapso(api);
    await silentThread();

    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(0);
    expect(api.calls.templates).toBe(1);
    now = new Date(now.getTime() + 30_000);
    await sweepOnce(ctx);
    expect(api.calls.templates).toBe(1);

    response = () =>
      Response.json({ error: { message: "Boom" } }, { status: 500 });
    now = new Date(now.getTime() + 15 * MIN_MS);
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(0);
    expect(api.calls.templates).toBe(2);
    now = new Date(now.getTime() + 30_000);
    await sweepOnce(ctx);
    expect(api.calls.templates).toBe(2);

    response = () => META_TEMPLATES;
    now = new Date(now.getTime() + 15 * MIN_MS);
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(1);
    expect(api.calls.templates).toBe(3);

    // Updating the company's settings invalidates the 15-minute backoff immediately.
    response = () => [{ ...META_TEMPLATES[0], status: "PAUSED" }];
    await silentThread();
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(0);
    expect(api.calls.templates).toBe(4);
    response = () => META_TEMPLATES;
    now = new Date(now.getTime() + 60_000);
    await db.company.update({
      where: { id: companyId },
      data: { updatedAt: now },
    });
    expect((await sweepOnce(ctx)).postWindowFollowUpsSent).toBe(1);
    expect(api.calls.templates).toBe(5);
  });
});
