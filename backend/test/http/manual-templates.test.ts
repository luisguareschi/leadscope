import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import {
  ChannelError,
  FakeChannel,
  type Channel,
} from "../../src/integrations/whatsapp/channel.js";
import { createKapsoChannel } from "../../src/integrations/whatsapp/kapso/kapso-channel.js";
import {
  FAKE_ALL_WHATSAPP_TEMPLATES,
  FAKE_WHATSAPP_TEMPLATES,
} from "../../src/integrations/whatsapp/templates.js";
import {
  createCompany,
  createTestContext,
  resetDb,
  settle,
  testDb,
  type TestContext,
} from "../support/harness.js";
import { TEST_KAPSO_WEBHOOK_SECRET } from "../support/test-env.js";

const db = testDb();
let ctx: TestContext;
let app: ReturnType<typeof createApp>;
let companyId: string;
let otherCompanyId: string;
let ana: string;

const asAna = { Authorization: "Bearer dev:ana@altamira.uy" };
const asOther = { Authorization: "Bearer dev:operador@otra.uy" };
const admin = { Authorization: "Bearer dev:admin@example.com" };

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

/** Meta's template objects, as Kapso's List message templates returns them. */
const META_TEMPLATES = [
  {
    name: "recordatorio",
    language: "es",
    status: "APPROVED",
    category: "UTILITY",
    components: [
      { type: "BODY", text: "Hola {{1}}, te llamamos el {{2}}." },
      { type: "FOOTER", text: "Altamira" },
    ],
  },
  {
    name: "promo_foto",
    language: "es",
    status: "APPROVED",
    category: "MARKETING",
    components: [
      { type: "HEADER", format: "IMAGE" },
      { type: "BODY", text: "Mira el nuevo proyecto." },
    ],
  },
  {
    name: "en_revision",
    language: "es",
    status: "PENDING",
    category: "MARKETING",
    components: [{ type: "BODY", text: "Pronto." }],
  },
];

function kapsoApi(
  templates: unknown[] = META_TEMPLATES,
  templatesStatus = 200,
) {
  return vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/platform/v1/whatsapp/phone_numbers/PNID-altamira")
      return Response.json({ data: { business_account_id: "WABA-1" } });
    if (url.pathname === "/meta/whatsapp/v24.0/WABA-1/message_templates")
      return templatesStatus === 200
        ? Response.json({ data: templates })
        : Response.json(
            { error: { message: "Invalid key" } },
            { status: templatesStatus },
          );
    if (url.pathname === "/meta/whatsapp/v24.0/PNID-altamira/messages")
      return Response.json({ messages: [{ id: "wamid.kapso.template" }] });
    return Response.json({}, { status: 500 });
  });
}

async function makeThread(data: Record<string, unknown> = {}) {
  return db.thread.create({
    data: {
      companyId,
      phone: "+59899111222",
      waId: "59899111222",
      name: "Ana Lead",
      // Past WhatsApp's 24-hour window: free text is refused, templates are not.
      lastInboundAt: hoursAgo(30),
      lastMessageAt: hoursAgo(30),
      ...data,
    },
  });
}

function sendTemplate(threadId: string, body: object, as = asAna) {
  return request(app)
    .post(`/internal/threads/${threadId}/templates`)
    .set(as)
    .send(body);
}

const reminder = {
  name: "recordatorio_cita",
  language: "es",
  parameters: ["Ana", "martes a las 10:00"],
};

function setup(
  options: {
    channel?: Channel;
    kapsoFetch?: typeof fetch;
    env?: Record<string, string>;
  } = {},
) {
  ctx = createTestContext({
    env: { PLATFORM_ADMIN_EMAILS: "admin@example.com", ...options.env },
    integrations: {
      ...(options.channel ? { channelFor: () => options.channel! } : {}),
      ...(options.kapsoFetch ? { kapsoFetch: options.kapsoFetch } : {}),
    },
  });
  app = createApp(ctx);
}

async function useKapso(kapsoFetch: typeof fetch) {
  await db.company.delete({ where: { id: companyId } });
  companyId = (
    await createCompany(db, {
      slug: "altamira",
      name: "Altamira",
      secrets: {
        kapsoApiKey: "kapso-key",
        kapsoWebhookSecret: TEST_KAPSO_WEBHOOK_SECRET,
      },
    })
  ).id;
  ana = (
    await db.operator.create({ data: { email: "ana@altamira.uy", companyId } })
  ).id;
  setup({
    kapsoFetch,
    channel: createKapsoChannel({
      apiKey: "kapso-key",
      phoneNumberId: "PNID-altamira",
      fetchImpl: kapsoFetch,
    }),
  });
}

beforeEach(async () => {
  await resetDb();
  companyId = (await createCompany(db, { slug: "altamira", name: "Altamira" }))
    .id;
  otherCompanyId = (await createCompany(db, { slug: "otra" })).id;
  ana = (
    await db.operator.create({ data: { email: "ana@altamira.uy", companyId } })
  ).id;
  await db.operator.create({
    data: { email: "operador@otra.uy", companyId: otherCompanyId },
  });
  setup();
});

describe("GET /internal/whatsapp/templates", () => {
  it("lists sample templates when the company has no Kapso number and fakes are allowed", async () => {
    const response = await request(app)
      .get("/internal/whatsapp/templates")
      .set(asAna)
      .expect(200);
    expect(response.body).toEqual({ templates: FAKE_WHATSAPP_TEMPLATES });
  });

  it("lists the number's approved templates from Kapso, parsed", async () => {
    const kapsoFetch = kapsoApi();
    await useKapso(kapsoFetch as typeof fetch);
    const response = await request(app)
      .get("/internal/whatsapp/templates")
      .set(asAna)
      .expect(200);
    expect(response.body.templates).toEqual([
      {
        name: "promo_foto",
        language: "es",
        status: "APPROVED",
        category: "MARKETING",
        headerText: null,
        bodyText: "Mira el nuevo proyecto.",
        footerText: null,
        variables: [],
        unsupportedReason: expect.stringContaining("una imagen"),
      },
      {
        name: "recordatorio",
        language: "es",
        status: "APPROVED",
        category: "UTILITY",
        headerText: null,
        bodyText: "Hola {{1}}, te llamamos el {{2}}.",
        footerText: "Altamira",
        variables: [
          { key: "1", named: false, example: null },
          { key: "2", named: false, example: null },
        ],
        unsupportedReason: null,
      },
    ]);
    const headers = new Headers(kapsoFetch.mock.calls[0]![1]?.headers);
    expect(headers.get("X-API-Key")).toBe("kapso-key");
  });

  it("includes non-approved templates when includeAll=true is requested", async () => {
    const fakeAll = await request(app)
      .get("/internal/whatsapp/templates?includeAll=true")
      .set(asAna)
      .expect(200);
    expect(fakeAll.body).toEqual({ templates: FAKE_ALL_WHATSAPP_TEMPLATES });

    const kapsoFetch = kapsoApi();
    await useKapso(kapsoFetch as typeof fetch);
    const response = await request(app)
      .get("/internal/whatsapp/templates?includeAll=true")
      .set(asAna)
      .expect(200);
    expect(
      response.body.templates.map((item: { name: string; status: string }) => [
        item.name,
        item.status,
      ]),
    ).toEqual([
      ["promo_foto", "APPROVED"],
      ["recordatorio", "APPROVED"],
      ["en_revision", "PENDING"],
    ]);
  });

  it("explains Kapso's refusals", async () => {
    await useKapso(kapsoApi(META_TEMPLATES, 401) as typeof fetch);
    const response = await request(app)
      .get("/internal/whatsapp/templates")
      .set(asAna)
      .expect(400);
    expect(response.body.error).toMatchObject({
      code: "kapso_unauthorized",
      message: expect.stringContaining("clave de API"),
    });
  });

  it("says WhatsApp is not configured when there is no Kapso number and no fakes", async () => {
    setup({ env: { ALLOW_FAKE_INTEGRATIONS: "false" } });
    const response = await request(app)
      .get("/internal/whatsapp/templates")
      .set(asAna)
      .expect(400);
    expect(response.body.error.code).toBe("whatsapp_not_configured");
  });

  it("needs a signed-in operator and reads only their company's number", async () => {
    await request(app).get("/internal/whatsapp/templates").expect(401);
    const kapsoFetch = kapsoApi();
    await useKapso(kapsoFetch as typeof fetch);
    const other = await request(app)
      .get("/internal/whatsapp/templates")
      .set(asOther)
      .expect(200);
    expect(other.body.templates).toEqual(FAKE_WHATSAPP_TEMPLATES);
    expect(kapsoFetch).not.toHaveBeenCalled();
  });
});

describe("POST /internal/threads/:id/templates", () => {
  it("sends a template after the 24-hour window, with its values, and takes the thread over", async () => {
    const thread = await makeThread({
      needsHuman: true,
      needsHumanReason: "lead_needs_human",
    });
    const response = await sendTemplate(thread.id, {
      ...reminder,
      parameters: ["  Ana\nLead ", "martes a las 10:00"],
    }).expect(201);

    expect(ctx.integrations.fakes.channel.sent).toMatchObject([
      {
        to: "59899111222",
        kind: "template",
        body: "recordatorio_cita",
        parameters: [{ text: "Ana Lead" }, { text: "martes a las 10:00" }],
      },
    ]);
    const body =
      "Hola Ana Lead, te recordamos que un asesor te llamará el martes a las 10:00. Si necesitas cambiar el horario, respóndenos por aquí.";
    expect(response.body.message).toMatchObject({
      direction: "outbound",
      type: "template",
      body,
      status: "sent",
      error: null,
      sentBy: { kind: "panel", email: "ana@altamira.uy", support: false },
    });
    expect(response.body.thread).toMatchObject({
      paused: true,
      needsHuman: false,
      botActivity: "paused",
      assignee: { id: ana },
      lastMessagePreview: expect.stringMatching(/^\[Plantilla\] Hola Ana Lead/),
    });
    const stored = await db.message.findFirstOrThrow({
      where: { direction: "outbound" },
    });
    expect(stored).toMatchObject({ sentById: ana, sentBySupport: false });
    expect(stored.waMessageId).toMatch(/^wamid\.fake\./);
  });

  it("works when the lead never wrote, and marks waiting lead messages handled", async () => {
    const thread = await makeThread({ lastInboundAt: null, source: "form" });
    await sendTemplate(thread.id, {
      name: "retomar_conversacion",
      language: "es",
    }).expect(201);
    expect(ctx.integrations.fakes.channel.sent).toHaveLength(1);
    expect(ctx.integrations.fakes.channel.sent[0]).not.toHaveProperty(
      "parameters",
    );

    const replied = await makeThread({
      phone: "+59899000002",
      waId: "59899000002",
    });
    await db.message.create({
      data: {
        companyId,
        threadId: replied.id,
        direction: "inbound",
        type: "text",
        body: "Hola",
      },
    });
    await sendTemplate(replied.id, {
      name: "retomar_conversacion",
      language: "es",
      parameters: [],
    }).expect(201);
    expect(
      await db.message.count({
        where: { threadId: replied.id, direction: "inbound", handledAt: null },
      }),
    ).toBe(0);
  });

  it("writes to a lead known only by their BSUID", async () => {
    const thread = await makeThread({
      phone: null,
      waId: null,
      bsuid: "UY.1234567890",
      username: "ana.lead",
    });
    await sendTemplate(thread.id, reminder).expect(201);
    expect(ctx.integrations.fakes.channel.sent).toMatchObject([
      {
        to: "UY.1234567890",
        recipient: "UY.1234567890",
        kind: "template",
      },
    ]);
  });

  it("sends through Kapso with Meta's body component", async () => {
    const kapsoFetch = kapsoApi();
    await useKapso(kapsoFetch as typeof fetch);
    const thread = await makeThread();
    const response = await sendTemplate(thread.id, {
      name: "recordatorio",
      language: "es",
      parameters: ["Ana", "martes"],
    }).expect(201);
    expect(response.body.message.body).toBe(
      "Hola Ana, te llamamos el martes.\n\nAltamira",
    );
    const send = kapsoFetch.mock.calls.find(([url]) =>
      String(url).endsWith("/messages"),
    )!;
    expect(JSON.parse(String(send[1]!.body))).toMatchObject({
      to: "59899111222",
      type: "template",
      template: {
        name: "recordatorio",
        language: { code: "es" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "Ana" },
              { type: "text", text: "martes" },
            ],
          },
        ],
      },
    });
  });

  it("queues a HubSpot write when HubSpot is on, and none when it is off", async () => {
    const thread = await makeThread();
    await sendTemplate(thread.id, reminder).expect(201);
    await settle(ctx);
    const contact = [...ctx.integrations.fakes.crm.contacts.values()][0];
    expect(contact?.lead.summary).toContain("te recordamos que un asesor");
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({ crmPendingAction: null, crmContactId: contact?.id });

    await db.company.update({
      where: { id: companyId },
      data: { hubspotEnabled: false },
    });
    const off = await makeThread({
      phone: "+59899000003",
      waId: "59899000003",
    });
    await sendTemplate(off.id, reminder).expect(201);
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: off.id } }),
    ).toMatchObject({ crmPendingAction: null, crmContactId: null });
  });

  it("stores a send WhatsApp refuses as failed, still takes the thread over, and writes nothing to HubSpot", async () => {
    const failing = new FakeChannel();
    failing.sendTemplate = async () => {
      throw new ChannelError("Template param format mismatch", 132018);
    };
    setup({ channel: failing });
    const thread = await makeThread();
    const response = await sendTemplate(thread.id, reminder).expect(201);
    expect(response.body.message).toMatchObject({
      type: "template",
      status: "failed",
      error: "Template param format mismatch",
    });
    expect(response.body.thread).toMatchObject({
      paused: true,
      assignee: { id: ana },
    });
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({ crmPendingAction: null });
  });

  it("refuses missing or empty values without touching the thread", async () => {
    const thread = await makeThread();
    for (const parameters of [undefined, ["Ana"], ["Ana", "  \n "]]) {
      const response = await sendTemplate(thread.id, {
        name: "recordatorio_cita",
        language: "es",
        ...(parameters ? { parameters } : {}),
      }).expect(400);
      expect(response.body.error.code).toBe("invalid_template_parameters");
    }
    expect(ctx.integrations.fakes.channel.sent).toHaveLength(0);
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({ paused: false, assignedToId: null });
    expect(await db.message.count()).toBe(0);
  });

  it("refuses templates that are not approved, in another language, or unsupported", async () => {
    const kapsoFetch = kapsoApi();
    await useKapso(kapsoFetch as typeof fetch);
    const thread = await makeThread();
    for (const [name, language, code] of [
      ["en_revision", "es", "template_not_found"],
      ["recordatorio", "en", "template_not_found"],
      ["promo_foto", "es", "template_unsupported"],
    ]) {
      const response = await sendTemplate(thread.id, {
        name,
        language,
      }).expect(400);
      expect(response.body.error.code).toBe(code);
    }
    expect(
      kapsoFetch.mock.calls.some(([url]) => String(url).endsWith("/messages")),
    ).toBe(false);
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({ paused: false });
  });

  it("rejects unknown fields and never reaches another company's thread", async () => {
    const thread = await makeThread();
    const extra = await sendTemplate(thread.id, {
      ...reminder,
      body: "texto libre",
    }).expect(400);
    expect(extra.body.error.code).toBe("invalid_input");
    await sendTemplate(thread.id, reminder, asOther).expect(404);
    expect(ctx.integrations.fakes.channel.sent).toHaveLength(0);
  });

  it("lets a platform admin send through support access, labeled with their email and audited", async () => {
    const thread = await makeThread();
    const response = await request(app)
      .post(`/internal/threads/${thread.id}/templates`)
      .set(admin)
      .set({ "X-Company-Id": companyId })
      .send(reminder)
      .expect(201);
    expect(response.body.message.sentBy).toEqual({
      kind: "panel",
      email: "admin@example.com",
      support: true,
    });
    expect(response.body.thread.assignee).toBeNull();
    await vi.waitFor(async () => {
      expect(await db.adminAuditEntry.findMany()).toMatchObject([
        {
          adminEmail: "admin@example.com",
          action: `POST /internal/threads/${thread.id}/templates`,
          status: 201,
        },
      ]);
    });
  });

  it("counts as a billed template in Métricas and excludes failed sends", async () => {
    const thread = await makeThread();
    await sendTemplate(thread.id, reminder).expect(201);
    const response = await request(app)
      .get("/internal/metrics")
      .set(asAna)
      .expect(200);
    expect(response.body.spend.whatsapp).toMatchObject({
      templates: 1,
      serviceMessages: 0,
    });

    const failing = new FakeChannel();
    failing.sendTemplate = async () => {
      throw new ChannelError("Meta refused", 132018);
    };
    setup({ channel: failing });
    await sendTemplate(thread.id, reminder).expect(201);
    const afterFail = await request(app)
      .get("/internal/metrics")
      .set(asAna)
      .expect(200);
    expect(afterFail.body.spend.whatsapp).toMatchObject({
      templates: 1,
      serviceMessages: 0,
    });
  });

  it("sends a named-variable template end to end through Kapso", async () => {
    const kapsoFetch = kapsoApi([
      {
        name: "saludo_nominal",
        language: "es_AR",
        status: "APPROVED",
        category: "UTILITY",
        parameter_format: "NAMED",
        components: [
          {
            type: "BODY",
            text: "Hola {{first_name}}, te escribe {{advisor}}.",
          },
        ],
      },
    ]);
    await useKapso(kapsoFetch as typeof fetch);
    const thread = await makeThread();
    const response = await sendTemplate(thread.id, {
      name: "saludo_nominal",
      language: "es_AR",
      parameters: ["Ana", "Vicky"],
    }).expect(201);
    expect(response.body.message.body).toBe("Hola Ana, te escribe Vicky.");
    const lookupCall = kapsoFetch.mock.calls.find(([url]) =>
      String(url).includes("/message_templates"),
    )!;
    expect(String(lookupCall[0])).toContain("name=saludo_nominal");
    expect(String(lookupCall[0])).toContain("status=APPROVED");
    const sendCall = kapsoFetch.mock.calls.find(([url]) =>
      String(url).endsWith("/messages"),
    )!;
    expect(JSON.parse(String(sendCall[1]!.body))).toMatchObject({
      template: {
        name: "saludo_nominal",
        language: { code: "es_AR" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", parameter_name: "first_name", text: "Ana" },
              { type: "text", parameter_name: "advisor", text: "Vicky" },
            ],
          },
        ],
      },
    });
  });

  it("preserves existing assignee, pausedAt, and stage, and works with an open window or assistantPaused", async () => {
    const bruno = (
      await db.operator.create({
        data: { email: "bruno@altamira.uy", companyId },
      })
    ).id;
    const pausedAt = hoursAgo(5);
    const thread = await makeThread({
      stage: "no_response",
      paused: true,
      pausedAt,
      assignedToId: bruno,
      assignedAt: pausedAt,
      lastInboundAt: hoursAgo(1),
    });
    await db.company.update({
      where: { id: companyId },
      data: { assistantPaused: true },
    });
    const response = await sendTemplate(thread.id, reminder).expect(201);
    expect(response.body.thread).toMatchObject({
      stage: "no_response",
      paused: true,
      pausedAt: pausedAt.toISOString(),
      assignee: { id: bruno },
    });
  });

  it("sanitizes values before enforcing the 1,024-character limit with a Spanish error", async () => {
    const thread = await makeThread();
    // 1,026 chars before collapsing runs of spaces -> 1,023 after sanitization, so accepted.
    await sendTemplate(thread.id, {
      name: "recordatorio_cita",
      language: "es",
      parameters: [`${"a".repeat(1020)}    bc`, "martes"],
    }).expect(201);

    const tooLong = await sendTemplate(thread.id, {
      name: "recordatorio_cita",
      language: "es",
      parameters: ["a".repeat(1025), "martes"],
    }).expect(400);
    expect(tooLong.body.error).toMatchObject({
      code: "invalid_template_parameters",
      message: expect.stringContaining("supera los 1024 caracteres"),
    });
  });
});
