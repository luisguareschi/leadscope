import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { recordInboundMessage } from "../../src/conversation/inbound.js";
import { sweepOnce } from "../../src/conversation/sweeper.js";
import {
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
const NOW = new Date("2026-12-07T15:00:00.000Z");
const PNID = "647015955153740";
const BUSINESS = "59829000000";
const asAna = { Authorization: "Bearer dev:ana@altamira.uy" };

let now: Date;
let ctx: TestContext;
let app: ReturnType<typeof createApp>;
let companyId: string;
let anaId: string;
let liveThreadId: string;

const minutesAgo = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000);
const unix = (minutes: number) =>
  String(Math.floor(minutesAgo(minutes).getTime() / 1000));

type ItemInput = {
  id: string;
  minutes: number;
  body?: string;
  phone?: string | null;
  bsuid?: string;
  name?: string;
  username?: string;
  status?: string;
  extra?: Record<string, unknown>;
};

const inboundItem = (input: ItemInput) => ({
  id: input.id,
  timestamp: unix(input.minutes),
  type: "text",
  ...(input.phone ? { from: input.phone } : {}),
  ...(input.bsuid ? { from_user_id: input.bsuid } : {}),
  text: { body: input.body ?? "Hola" },
  ...input.extra,
  kapso: {
    direction: "inbound",
    status: "received",
    origin: "history_sync",
    phone_number: input.phone ?? null,
    phone_number_id: PNID,
    contact_name: input.name ?? null,
    ...(input.username ? { username: input.username } : {}),
  },
});

const outboundItem = (input: ItemInput) => ({
  id: input.id,
  timestamp: unix(input.minutes),
  type: "text",
  from: BUSINESS,
  ...(input.phone ? { to: input.phone } : {}),
  ...(input.bsuid ? { to_user_id: input.bsuid } : {}),
  text: { body: input.body ?? "Hola" },
  kapso: {
    direction: "outbound",
    status: input.status ?? "delivered",
    origin: "business_app",
    phone_number: input.phone ?? null,
    phone_number_id: PNID,
    contact_name: input.name ?? null,
  },
});

const ANA = "59899111222";
const BRUNO = "59899333444";
const DIEGO = "59899555666";
const ELENA = "59899777888";

/** Everything Kapso has for the number, in no particular order (sorted newest first below). */
const HISTORY = [
  // Ana: a conversation someone on the business side answered.
  inboundItem({
    id: "wamid.a1",
    minutes: 180,
    phone: ANA,
    name: "Ana",
    body: "Hola, busco un 2 dormitorios",
  }),
  outboundItem({
    id: "wamid.a2",
    minutes: 170,
    phone: ANA,
    name: "Ana",
    status: "read",
    body: "¡Hola Ana! Te paso precios.",
  }),
  inboundItem({
    id: "wamid.a3",
    minutes: 120,
    phone: ANA,
    name: "Ana",
    body: "Gracias",
  }),
  outboundItem({
    id: "wamid.a4",
    minutes: 105,
    phone: ANA,
    name: "Ana",
    body: "De nada",
  }),
  // Bruno: wrote, nobody answered.
  inboundItem({ id: "wamid.b1", minutes: 300, phone: BRUNO, name: "Bruno" }),
  {
    ...inboundItem({ id: "wamid.b2", minutes: 240, phone: BRUNO }),
    type: "image",
    text: undefined,
    image: { id: "media-b2", mime_type: "image/jpeg", caption: "¿Este?" },
  },
  // Carla: hides her number (BSUID and username only).
  inboundItem({
    id: "wamid.c1",
    minutes: 360,
    bsuid: "CO.111",
    username: "@carla.uy",
    name: "Carla",
  }),
  // Diego: BSUID-only and phone-only messages, linked by his oldest message carrying both.
  inboundItem({
    id: "wamid.d1",
    minutes: 480,
    phone: DIEGO,
    bsuid: "CO.222",
    name: "Diego",
  }),
  outboundItem({ id: "wamid.d2", minutes: 470, phone: DIEGO }),
  inboundItem({ id: "wamid.d3", minutes: 420, bsuid: "CO.222" }),
  outboundItem({
    id: "wamid.d4",
    minutes: 410,
    phone: DIEGO,
    status: "failed",
    body: "No llegó",
  }),
  // Elena: older messages of a thread LeadScope already has, plus the live ones it stored.
  inboundItem({
    id: "wamid.e1",
    minutes: 30 * 60,
    phone: ELENA,
    name: "Elena",
    body: "Consulta vieja",
  }),
  outboundItem({
    id: "wamid.e2",
    minutes: 29 * 60,
    phone: ELENA,
    status: "read",
    body: "Respuesta vieja",
  }),
  inboundItem({
    id: "wamid.live.1",
    minutes: 10,
    phone: ELENA,
    name: "Elena",
    body: "Quiero visitar",
  }),
  outboundItem({
    id: "wamid.live.2",
    minutes: 9,
    phone: ELENA,
    body: "¡Gracias! Un asesor te llama.",
  }),
  // Not imported: no contact id, a reaction, another number.
  {
    id: "wamid.noid",
    timestamp: unix(50),
    type: "text",
    text: { body: "?" },
    kapso: { direction: "inbound", status: "received", phone_number_id: PNID },
  },
  {
    ...inboundItem({ id: "wamid.reaction", minutes: 100, phone: ANA }),
    type: "reaction",
  },
  {
    ...inboundItem({ id: "wamid.other", minutes: 100, phone: "59899000111" }),
    kapso: {
      direction: "inbound",
      phone_number: "59899000111",
      phone_number_id: "another-number",
    },
  },
].sort((a, b) => Number(b.timestamp) - Number(a.timestamp));

/** Three pages, newest first, with one message repeated across a page boundary. */
function historyPages(): Map<
  string | null,
  { data: unknown[]; next: string | null }
> {
  const third = Math.ceil(HISTORY.length / 3);
  const page1 = HISTORY.slice(0, third);
  const page2 = [page1.at(-1)!, ...HISTORY.slice(third, third * 2)];
  const page3 = HISTORY.slice(third * 2);
  return new Map([
    [null, { data: page1, next: "p2" }],
    ["p2", { data: page2, next: "p3" }],
    ["p3", { data: page3, next: null }],
  ]);
}

const kapsoCalls: Array<{ method: string; url: string }> = [];
let kapsoResponder: (url: URL) => Response;

const kapsoFetch = vi.fn(
  async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    kapsoCalls.push({ method: init?.method ?? "GET", url: url.toString() });
    return kapsoResponder(url);
  },
);

function serveHistory() {
  const pages = historyPages();
  kapsoResponder = (url) => {
    if (url.pathname !== "/platform/v1/whatsapp/messages")
      return Response.json({ error: "unexpected" }, { status: 500 });
    const page = pages.get(url.searchParams.get("after"));
    if (!page) return Response.json({ error: "bad cursor" }, { status: 400 });
    return Response.json({
      data: page.data,
      paging: {
        cursors: { before: "x", after: page.next },
        next: page.next,
        previous: null,
      },
    });
  };
}

async function setup(
  options: { phoneNumberId?: string | null; apiKey?: string | null } = {},
) {
  await resetDb();
  kapsoCalls.length = 0;
  kapsoFetch.mockClear();
  serveHistory();
  now = NOW;
  const company = await createCompany(db, {
    slug: "altamira",
    phoneNumberId: options.phoneNumberId ?? PNID,
    config: {
      followUp: { enabled: true, delayHours: 1, maxCount: 2 },
      inactivity: { noResponseHours: 1 },
    },
    secrets: {
      ...(options.apiKey === null
        ? {}
        : { kapsoApiKey: options.apiKey ?? "kapso-key" }),
      kapsoWebhookSecret: TEST_KAPSO_WEBHOOK_SECRET,
      formLeadSecret: "form-secret",
    },
  });
  companyId = company.id;
  if (options.phoneNumberId === null)
    await db.company.update({
      where: { id: companyId },
      data: { whatsappPhoneNumberId: null },
    });
  anaId = (
    await db.operator.create({
      data: { email: "ana@altamira.uy", companyId },
    })
  ).id;

  // A live thread already handed to an advisor and synced to HubSpot.
  const live = await db.thread.create({
    data: {
      companyId,
      phone: `+${ELENA}`,
      waId: ELENA,
      name: "Elena",
      stage: "to_contact",
      state: "handoff",
      handedOffAt: minutesAgo(10),
      assignedToId: anaId,
      assignedAt: minutesAgo(8),
      crmContactId: "hs-1",
      crmSyncedAt: minutesAgo(9),
      createdAt: minutesAgo(10),
      lastInboundAt: minutesAgo(10),
      lastMessageAt: minutesAgo(9),
      lastMessagePreview: "¡Gracias! Un asesor te llama.",
    },
  });
  liveThreadId = live.id;
  await db.message.createMany({
    data: [
      {
        companyId,
        threadId: live.id,
        direction: "inbound",
        type: "text",
        body: "Quiero visitar",
        waMessageId: "wamid.live.1",
        sentAt: minutesAgo(10),
        handledAt: minutesAgo(10),
      },
      {
        companyId,
        threadId: live.id,
        direction: "outbound",
        type: "text",
        body: "¡Gracias! Un asesor te llama.",
        waMessageId: "wamid.live.2",
        status: "delivered",
        sentAt: minutesAgo(9),
      },
    ],
  });

  ctx = createTestContext({
    integrations: { kapsoFetch: kapsoFetch as typeof fetch },
    now: () => now,
  });
  app = createApp(ctx);
}

const sync = () =>
  request(app).post("/internal/whatsapp/sync-history").set(asAna);

const threadByPhone = (digits: string) =>
  db.thread.findUniqueOrThrow({
    where: { companyId_phone: { companyId, phone: `+${digits}` } },
    include: { messages: { orderBy: { sentAt: "asc" } } },
  });

describe("POST /internal/whatsapp/sync-history", () => {
  beforeEach(() => setup());

  it("needs a signed-in operator", async () => {
    await request(app).post("/internal/whatsapp/sync-history").expect(401);
    expect(kapsoFetch).not.toHaveBeenCalled();
  });

  it("refuses without a Phone number ID", async () => {
    await setup({ phoneNumberId: null });
    const response = await sync().expect(400);
    expect(response.body.error).toMatchObject({
      code: "whatsapp_not_configured",
      message:
        "Guarda el Phone number ID y la clave de API de Kapso antes de sincronizar el historial.",
    });
    expect(kapsoFetch).not.toHaveBeenCalled();
  });

  it("refuses without a Kapso API key", async () => {
    await setup({ apiKey: null });
    const response = await sync().expect(400);
    expect(response.body.error.code).toBe("whatsapp_not_configured");
    expect(kapsoFetch).not.toHaveBeenCalled();
  });

  it.each([
    [401, 400, "kapso_unauthorized"],
    [404, 400, "kapso_not_found"],
    [429, 429, "kapso_rate_limited"],
    [503, 502, "kapso_error"],
  ])(
    "answers Kapso's %i with %i and imports nothing",
    async (kapsoStatus, status, code) => {
      kapsoResponder = () =>
        Response.json({ error: "nope" }, { status: kapsoStatus });
      const response = await sync().expect(status);
      expect(response.body.error.code).toBe(code);
      expect(await db.thread.count()).toBe(1);
    },
  );

  it("imports every conversation paused, without replying, following up, or writing HubSpot", async () => {
    const response = await sync().expect(200);
    expect(response.body).toEqual({
      conversationsFound: 5,
      threadsCreated: 4,
      threadsUpdated: 1,
      messagesImported: 13,
      messagesSkipped: 1,
      pagesFetched: 3,
      truncated: false,
      rateLimited: false,
    });
    // Kapso was only read.
    expect(kapsoCalls.map((call) => call.method)).toEqual([
      "GET",
      "GET",
      "GET",
    ]);

    const ana = await threadByPhone(ANA);
    expect(ana).toMatchObject({
      name: "Ana",
      source: "whatsapp",
      stage: "contacted",
      state: "answer",
      paused: true,
      pausedAt: NOW,
      needsHuman: false,
      contactedAt: minutesAgo(105),
      createdAt: minutesAgo(180),
      lastInboundAt: minutesAgo(120),
      lastMessageAt: minutesAgo(105),
      lastMessagePreview: "De nada",
      crmPendingAction: null,
      crmSyncedAt: null,
      crmContactId: null,
      assignedToId: null,
    });
    expect(
      ana.messages.map((m) => [m.waMessageId, m.direction, m.status]),
    ).toEqual([
      ["wamid.a1", "inbound", null],
      ["wamid.a2", "outbound", "read"],
      ["wamid.a3", "inbound", null],
      ["wamid.a4", "outbound", "delivered"],
    ]);
    for (const message of ana.messages) {
      expect(message.imported).toBe(true);
      expect(message.sentByEmail).toBeNull();
      expect(message.createdAt).toEqual(message.sentAt);
      expect(message.handledAt).toEqual(
        message.direction === "inbound" ? message.sentAt : null,
      );
    }

    const bruno = await threadByPhone(BRUNO);
    expect(bruno).toMatchObject({
      name: "Bruno",
      stage: "qualifying",
      state: "greeting",
      paused: true,
      contactedAt: null,
      createdAt: minutesAgo(300),
      lastInboundAt: minutesAgo(240),
      lastMessagePreview: "[Imagen] ¿Este?",
    });
    expect(bruno.messages[1]).toMatchObject({
      type: "image",
      body: "¿Este?",
      mediaPath: null,
      mediaMimeType: "image/jpeg",
    });

    const carla = await db.thread.findUniqueOrThrow({
      where: { companyId_bsuid: { companyId, bsuid: "CO.111" } },
      include: { messages: true },
    });
    expect(carla).toMatchObject({
      phone: null,
      waId: null,
      username: "carla.uy",
      name: "Carla",
      stage: "qualifying",
      paused: true,
    });
    expect(carla.messages).toHaveLength(1);

    // Diego's BSUID-only and phone-only messages land in one thread.
    const diego = await threadByPhone(DIEGO);
    expect(diego).toMatchObject({
      bsuid: "CO.222",
      waId: DIEGO,
      name: "Diego",
      stage: "contacted",
      contactedAt: minutesAgo(410),
    });
    expect(diego.messages.map((m) => m.waMessageId)).toEqual([
      "wamid.d1",
      "wamid.d2",
      "wamid.d3",
      "wamid.d4",
    ]);
    expect(
      await db.thread.count({ where: { companyId, bsuid: "CO.222" } }),
    ).toBe(1);

    // Nothing was answered, sent, or queued for HubSpot.
    await settle(ctx);
    expect(ctx.llm.calls).toHaveLength(0);
    expect(ctx.integrations.fakes.channel.sent).toHaveLength(0);
    expect(ctx.integrations.fakes.crm.contacts.size).toBe(0);
    expect(
      await db.thread.count({ where: { crmPendingAction: { not: null } } }),
    ).toBe(0);
    expect(
      await db.message.count({
        where: { direction: "inbound", handledAt: null },
      }),
    ).toBe(0);
  });

  it("leaves the sweeper nothing to do: no replies, follow-ups, no_response, or CRM writes", async () => {
    await sync().expect(200);
    const first = await sweepOnce(ctx);
    now = new Date(NOW.getTime() + 30 * 3_600_000);
    const later = await sweepOnce(ctx);
    for (const sweep of [first, later]) {
      expect(sweep).toEqual({
        scheduled: 0,
        crmRetried: 0,
        followUpsSent: 0,
        markedNoResponse: 0,
        postWindowFollowUpsSent: 0,
      });
    }
    await settle(ctx);
    expect(ctx.llm.calls).toHaveLength(0);
    expect(kapsoCalls.every((call) => call.method === "GET")).toBe(true);
    expect(await db.thread.count({ where: { stage: "no_response" } })).toBe(0);
  });

  it("imports nothing twice when run again", async () => {
    await sync().expect(200);
    const threads = await db.thread.count();
    const messages = await db.message.count();
    const again = await sync().expect(200);
    expect(again.body).toMatchObject({
      conversationsFound: 5,
      threadsCreated: 0,
      threadsUpdated: 0,
      messagesImported: 0,
    });
    expect(await db.thread.count()).toBe(threads);
    expect(await db.message.count()).toBe(messages);
  });

  it("adds only the missing history to a live thread and keeps its stage, pause, assignee and CRM state", async () => {
    await sync().expect(200);
    const elena = await db.thread.findUniqueOrThrow({
      where: { id: liveThreadId },
      include: { messages: { orderBy: { sentAt: "asc" } } },
    });
    expect(elena).toMatchObject({
      stage: "to_contact",
      state: "handoff",
      paused: false,
      pausedAt: null,
      assignedToId: anaId,
      contactedAt: null,
      crmContactId: "hs-1",
      crmSyncedAt: minutesAgo(9),
      crmPendingAction: null,
      createdAt: minutesAgo(10),
      lastInboundAt: minutesAgo(10),
      lastMessageAt: minutesAgo(9),
      lastMessagePreview: "¡Gracias! Un asesor te llama.",
    });
    expect(elena.messages.map((m) => [m.waMessageId, m.imported])).toEqual([
      ["wamid.e1", true],
      ["wamid.e2", true],
      ["wamid.live.1", false],
      ["wamid.live.2", false],
    ]);
  });

  it("leaves messages from the last minutes to the live webhook, so they still get a reply", async () => {
    const recent = inboundItem({
      id: "wamid.live.3",
      minutes: 2,
      phone: ELENA,
      name: "Elena",
      body: "¿Y el precio?",
    });
    const newLead = inboundItem({
      id: "wamid.new.1",
      minutes: 1,
      phone: "59899555444",
      name: "Fede",
    });
    kapsoResponder = () =>
      Response.json({
        data: [newLead, recent, ...HISTORY],
        paging: { next: null },
      });
    const response = await sync().expect(200);
    expect(response.body).toMatchObject({
      conversationsFound: 5,
      threadsCreated: 4,
      messagesImported: 13,
    });
    expect(
      await db.message.count({
        where: { waMessageId: { in: ["wamid.live.3", "wamid.new.1"] } },
      }),
    ).toBe(0);
    expect(await db.thread.count({ where: { phone: "+59899555444" } })).toBe(0);

    const recorded = await recordInboundMessage(
      ctx,
      inbound(PNID, {
        waMessageId: "wamid.live.3",
        from: ELENA,
        body: "¿Y el precio?",
        sentAt: minutesAgo(2),
      }),
    );
    expect(recorded).toMatchObject({ status: "recorded", needsReply: true });
  });

  it("reads only the last 14 days and stops after a page with nothing newer", async () => {
    const old = (id: string, days: number) =>
      inboundItem({
        id,
        minutes: days * 24 * 60,
        phone: "59899555444",
        name: "Fede",
      });
    const pages = [
      { data: [...HISTORY, old("wamid.old.1", 15)], next: "p2" },
      { data: [old("wamid.old.2", 16), old("wamid.old.3", 17)], next: "p3" },
    ];
    let calls = 0;
    kapsoResponder = () => {
      const page = pages[calls];
      calls += 1;
      return page
        ? Response.json({ data: page.data, paging: { next: page.next } })
        : Response.json(
            { error: "should not page past the window" },
            { status: 500 },
          );
    };
    const response = await sync().expect(200);
    expect(response.body).toMatchObject({
      conversationsFound: 5,
      messagesImported: 13,
      pagesFetched: 2,
      rateLimited: false,
    });
    expect(calls).toBe(2);
    expect(
      await db.message.count({
        where: { waMessageId: { startsWith: "wamid.old." } },
      }),
    ).toBe(0);
  });

  it("imports the pages it read when Kapso keeps answering 429", async () => {
    let calls = 0;
    kapsoResponder = () => {
      calls += 1;
      return calls === 1
        ? Response.json({ data: HISTORY, paging: { next: "older" } })
        : Response.json({ error: "Too many requests" }, { status: 429 });
    };
    const response = await sync().expect(200);
    expect(response.body).toMatchObject({
      messagesImported: 13,
      pagesFetched: 1,
      rateLimited: true,
    });
  });

  it("keeps imported threads quiet when the lead writes again", async () => {
    await sync().expect(200);
    const recorded = await recordInboundMessage(
      ctx,
      inbound(PNID, { from: BRUNO, body: "¿Siguen ahí?", sentAt: NOW }),
    );
    expect(recorded).toMatchObject({ status: "recorded", needsReply: false });
    await settle(ctx);
    expect(ctx.llm.calls).toHaveLength(0);
    expect(kapsoCalls.every((call) => call.method === "GET")).toBe(true);
  });

  it("leaves imported messages out of the WhatsApp spend estimate", async () => {
    await sync().expect(200);
    const response = await request(app)
      .get("/internal/metrics?from=2026-12-01&to=2026-12-07")
      .set(asAna)
      .expect(200);
    // Only the assistant's live reply to Elena is a WhatsApp send.
    expect(response.body.spend.whatsapp).toMatchObject({
      templates: 0,
      serviceMessages: 1,
      currentMonthTotalMessages: 2,
    });
    expect(response.body.assistant.failedOutboundMessages).toBe(0);
  });

  it("returns imported: true on imported messages in the thread view, and marks Business App replies", async () => {
    await sync().expect(200);
    const response = await request(app)
      .get(`/internal/threads/${liveThreadId}`)
      .set(asAna)
      .expect(200);
    expect(
      response.body.messages.map(
        (m: { body: string; imported: boolean; sentBy: unknown }) => [
          m.body,
          m.imported,
          m.sentBy,
        ],
      ),
    ).toEqual([
      ["Consulta vieja", true, null],
      // Kapso says it was written in the WhatsApp Business App.
      ["Respuesta vieja", true, { kind: "whatsapp_app" }],
      ["Quiero visitar", false, null],
      ["¡Gracias! Un asesor te llama.", false, null],
    ]);
  });
});
