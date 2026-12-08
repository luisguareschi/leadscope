import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { loadEnv } from "../../src/config/env.js";
import { recordInboundMessage } from "../../src/conversation/inbound.js";
import { createFormLead } from "../../src/features/form-leads/create-form-lead.service.js";
import type {
  PushPayload,
  PushSendOutcome,
  PushSender,
  PushSubscriptionTarget,
} from "../../src/integrations/push/push-sender.js";
import {
  createCompany,
  createTestContext,
  inbound,
  resetDb,
  settle,
  testDb,
} from "../support/harness.js";

const db = testDb();
const TEST_VAPID_PUBLIC = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrx";

type RecordedPush = {
  target: PushSubscriptionTarget;
  payload: PushPayload;
};

function fakePushSender(
  outcomesByEndpoint: Record<string, PushSendOutcome> = {},
): PushSender & { sent: RecordedPush[] } {
  const sent: RecordedPush[] = [];
  return {
    enabled: true,
    publicKey: TEST_VAPID_PUBLIC,
    sent,
    async send(target, payload) {
      const outcome = outcomesByEndpoint[target.endpoint] ?? { status: "sent" };
      if (outcome.status === "sent") sent.push({ target, payload });
      return outcome;
    },
  };
}

const subPayload = (endpoint: string, userAgent = "Chrome en macOS") => ({
  endpoint,
  keys: {
    p256dh:
      "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
    auth: "tBHItJI5svbpez7KI4CCXg",
  },
  userAgent,
});

const ana = { Authorization: "Bearer dev:ana@example.com" };
const bruno = { Authorization: "Bearer dev:bruno@example.com" };
const admin = { Authorization: "Bearer dev:admin@example.com" };
const inCompany = (companyId: string) => ({ "X-Company-Id": companyId });

describe("Web Push notifications", () => {
  beforeEach(async () => {
    await resetDb(db);
  });

  it("rejects half-configured VAPID environment variables and invalid VAPID_SUBJECT", () => {
    expect(() =>
      loadEnv({
        NODE_ENV: "test",
        DATABASE_URL: "postgresql://localhost/test",
        SECRETS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
        VAPID_PUBLIC_KEY: TEST_VAPID_PUBLIC,
      }),
    ).toThrow(/VAPID_PRIVATE_KEY/);

    expect(() =>
      loadEnv({
        NODE_ENV: "test",
        DATABASE_URL: "postgresql://localhost/test",
        SECRETS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
        VAPID_PUBLIC_KEY: TEST_VAPID_PUBLIC,
        VAPID_PRIVATE_KEY: "private-key",
        VAPID_SUBJECT: "soporte@leadscope.app",
      }),
    ).toThrow(/VAPID_SUBJECT/);
  });

  it("reports disabled status and returns 503 for test push when VAPID is not configured", async () => {
    const company = await createCompany(db, { slug: "alpha", name: "Alpha" });
    await db.operator.create({
      data: { companyId: company.id, email: "ana@example.com" },
    });
    const ctx = createTestContext();
    const app = createApp(ctx);

    const status = await request(app).get("/internal/push/status").set(ana);
    expect(status.status).toBe(200);
    expect(status.body).toEqual({
      configured: false,
      canSubscribe: true,
      vapidPublicKey: null,
      subscriptionCount: 0,
      subscribedOnThisDevice: false,
      preferences: {
        needsHuman: true,
        handedOff: true,
        pausedReply: true,
        newLead: false,
      },
      companyName: "Alpha",
    });

    const testRes = await request(app)
      .post("/internal/push/test")
      .set(ana)
      .send({});
    expect(testRes.status).toBe(503);
    expect(testRes.body.error.code).toBe("push_not_configured");
  });

  it("manages subscriptions, enforces push-host allowlist, isolates deletes, blocks archived test push, and handles per-company preferences", async () => {
    const alpha = await createCompany(db, { slug: "alpha", name: "Alpha" });
    const beta = await createCompany(db, { slug: "beta", name: "Beta" });
    const anaPhone = "https://fcm.googleapis.com/fcm/send/ana-phone";
    const goneEndpoint = "https://web.push.apple.com/gone-device";
    await db.operator.createMany({
      data: [
        { companyId: alpha.id, email: "ana@example.com" },
        { companyId: beta.id, email: "ana@example.com" },
        { companyId: alpha.id, email: "bruno@example.com" },
        {
          companyId: alpha.id,
          email: "archived@example.com",
          archivedAt: new Date(),
        },
      ],
    });
    const sender = fakePushSender({
      [goneEndpoint]: { status: "gone", statusCode: 410 },
    });
    const ctx = createTestContext({
      pushSender: sender,
      env: { PLATFORM_ADMIN_EMAILS: "admin@example.com" },
    });
    const app = createApp(ctx);

    // Rejects non-HTTPS, private, arbitrary, credentialed, and non-443 endpoints.
    for (const invalidEndpoint of [
      "http://fcm.googleapis.com/insecure",
      "https://127.0.0.1/ssrf",
      "https://evil.example/ssrf",
      "https://user:pass@fcm.googleapis.com/creds",
      "https://fcm.googleapis.com:8443/port",
    ]) {
      const bad = await request(app)
        .post("/internal/push/subscriptions")
        .set(ana)
        .send(subPayload(invalidEndpoint));
      expect(bad.status).toBe(400);
    }

    // Pure platform admin without operator rows cannot subscribe, test, or update company prefs.
    const adminSub = await request(app)
      .post("/internal/push/subscriptions")
      .set(admin)
      .send(subPayload("https://fcm.googleapis.com/fcm/send/admin"));
    expect(adminSub.status).toBe(403);

    const archivedTest = await request(app)
      .post("/internal/push/test")
      .set({ Authorization: "Bearer dev:archived@example.com" })
      .send({});
    expect(archivedTest.status).toBe(403);

    const adminStatus = await request(app)
      .get("/internal/push/status")
      .set(admin)
      .set(inCompany(alpha.id));
    expect(adminStatus.status).toBe(200);
    expect(adminStatus.body.canSubscribe).toBe(false);
    expect(adminStatus.body.preferences).toBeNull();

    const adminPref = await request(app)
      .patch("/internal/push/preferences")
      .set(admin)
      .set(inCompany(alpha.id))
      .send({ newLead: true });
    expect(adminPref.status).toBe(403);

    // Ana registers two devices; status reflects endpoint match and count.
    await request(app)
      .post("/internal/push/subscriptions")
      .set(ana)
      .send(subPayload(anaPhone))
      .expect(200);
    await request(app)
      .post("/internal/push/subscriptions")
      .set(ana)
      .send(subPayload(goneEndpoint))
      .expect(200);

    const status = await request(app)
      .get("/internal/push/status")
      .query({ endpoint: anaPhone })
      .set(ana)
      .set(inCompany(alpha.id));
    expect(status.status).toBe(200);
    expect(status.body.configured).toBe(true);
    expect(status.body.vapidPublicKey).toBe(TEST_VAPID_PUBLIC);
    expect(status.body.subscriptionCount).toBe(2);
    expect(status.body.subscribedOnThisDevice).toBe(true);

    // Test push delivers to valid device and prunes 410 Gone subscription.
    const testRes = await request(app)
      .post("/internal/push/test")
      .set(ana)
      .send({});
    expect(testRes.status).toBe(200);
    expect(testRes.body).toEqual({ sent: 1, failed: 0, removed: 1 });
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.payload.url).toBe("/threads");

    const remaining = await db.pushSubscription.findMany({
      where: { userEmail: "ana@example.com" },
    });
    expect(remaining.map((r) => r.endpoint)).toEqual([anaPhone]);

    // Bruno cannot delete Ana's subscription.
    const wrongDelete = await request(app)
      .delete("/internal/push/subscriptions")
      .set(bruno)
      .send({ endpoint: anaPhone });
    expect(wrongDelete.status).toBe(200);
    expect(wrongDelete.body).toEqual({ ok: true, removed: 0 });

    // If Bruno registers the exact same browser endpoint (shared computer), ownership transfers.
    await request(app)
      .post("/internal/push/subscriptions")
      .set(bruno)
      .send(subPayload(anaPhone))
      .expect(200);
    const owner = await db.pushSubscription.findUniqueOrThrow({
      where: { endpoint: anaPhone },
    });
    expect(owner.userEmail).toBe("bruno@example.com");

    // Multi-company preferences are independent per company.
    await request(app)
      .patch("/internal/push/preferences")
      .set(ana)
      .set(inCompany(alpha.id))
      .send({ newLead: true, handedOff: false })
      .expect(200);

    const alphaStatus = await request(app)
      .get("/internal/push/status")
      .set(ana)
      .set(inCompany(alpha.id));
    const betaStatus = await request(app)
      .get("/internal/push/status")
      .set(ana)
      .set(inCompany(beta.id));
    expect(alphaStatus.body.preferences).toEqual({
      needsHuman: true,
      handedOff: false,
      pausedReply: true,
      newLead: true,
    });
    expect(betaStatus.body.preferences).toEqual({
      needsHuman: true,
      handedOff: true,
      pausedReply: true,
      newLead: false,
    });
  });

  it("dispatches handed_off and needs_human pushes with company deep links and respects preferences", async () => {
    const company = await createCompany(db, {
      slug: "altamira",
      name: "Altamira",
      phoneNumberId: "PNID-1",
    });
    await db.operator.createMany({
      data: [
        { companyId: company.id, email: "ana@example.com" },
        {
          companyId: company.id,
          email: "bruno@example.com",
          pushPreferences: {
            needsHuman: false,
            handedOff: true,
            pausedReply: true,
            newLead: false,
          },
        },
        {
          companyId: company.id,
          email: "archived@example.com",
          archivedAt: new Date(),
        },
      ],
    });
    await db.pushSubscription.createMany({
      data: [
        {
          userEmail: "ana@example.com",
          endpoint: "https://push.example/ana",
          p256dh: "k1",
          auth: "a1",
        },
        {
          userEmail: "bruno@example.com",
          endpoint: "https://push.example/bruno",
          p256dh: "k2",
          auth: "a2",
        },
        {
          userEmail: "archived@example.com",
          endpoint: "https://push.example/archived",
          p256dh: "k3",
          auth: "a3",
        },
      ],
    });

    const sender = fakePushSender();
    const ctx = createTestContext({ pushSender: sender });

    // Turn 1: lead qualifies and transitions to to_contact (newLead is off by default).
    ctx.llm.push({
      reply: "Perfecto, un asesor te va a contactar.",
      intent: "qualified",
      collected: {
        interest: "2 dormitorios",
        budget: "USD 200k",
        knowsProjects: "Sí",
      },
      summary: "- Busca 2 dormitorios en Pocitos\n- Presupuesto USD 200k",
    });

    const first = await recordInboundMessage(
      ctx,
      inbound("PNID-1", {
        from: "59899111222",
        profileName: "Lucía",
        body: "Busco 2 dormitorios con USD 200k y ya conozco el proyecto",
      }),
    );
    expect(first.status).toBe("recorded");
    if (first.status !== "recorded") return;
    ctx.replies.schedule(first.threadId);
    await settle(ctx);

    // Both Ana and Bruno have handedOff=true; archived operator is excluded.
    expect(sender.sent).toHaveLength(2);
    expect(sender.sent.map((s) => s.target.endpoint).sort()).toEqual([
      "https://push.example/ana",
      "https://push.example/bruno",
    ]);
    expect(sender.sent[0]?.payload).toEqual({
      title: "Lead listo para contactar · Lucía",
      body: "Busca 2 dormitorios en Pocitos",
      tag: `thread-${first.threadId}`,
      url: `/threads/${first.threadId}?company=${company.id}`,
    });

    // Turn 2 on another lead: lead asks for a human -> only Ana (needsHuman=true) gets notified.
    sender.sent.length = 0;
    ctx.llm.push({
      reply: "Te paso con un asesor ahora mismo.",
      needsHuman: true,
    });
    const second = await recordInboundMessage(
      ctx,
      inbound("PNID-1", {
        from: "59899333444",
        profileName: "Martín",
        body: "Quiero hablar con una persona ya",
      }),
    );
    expect(second.status).toBe("recorded");
    if (second.status !== "recorded") return;
    ctx.replies.schedule(second.threadId);
    await settle(ctx);

    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.target.endpoint).toBe("https://push.example/ana");
    expect(sender.sent[0]?.payload).toEqual({
      title: "Martín requiere asesor",
      body: "Pidió hablar con una persona en Altamira.",
      tag: `thread-${second.threadId}`,
      url: `/threads/${second.threadId}?company=${company.id}`,
    });
  });

  it("routes paused_reply to the assignee only, and falls back to the team when unassigned or assignee archived", async () => {
    const company = await createCompany(db, {
      slug: "altamira",
      name: "Altamira",
      phoneNumberId: "PNID-2",
    });
    const opAna = await db.operator.create({
      data: { companyId: company.id, email: "ana@example.com" },
    });
    await db.operator.create({
      data: { companyId: company.id, email: "bruno@example.com" },
    });
    await db.pushSubscription.createMany({
      data: [
        {
          userEmail: "ana@example.com",
          endpoint: "https://push.example/ana",
          p256dh: "k1",
          auth: "a1",
        },
        {
          userEmail: "bruno@example.com",
          endpoint: "https://push.example/bruno",
          p256dh: "k2",
          auth: "a2",
        },
      ],
    });
    const thread = await db.thread.create({
      data: {
        companyId: company.id,
        phone: "+59899555666",
        waId: "59899555666",
        name: "Sofía",
        paused: true,
        pausedAt: new Date(),
        assignedToId: opAna.id,
      },
    });

    const sender = fakePushSender();
    const ctx = createTestContext({ pushSender: sender });

    // Assigned to Ana -> only Ana gets notified.
    await recordInboundMessage(
      ctx,
      inbound("PNID-2", {
        from: "59899555666",
        profileName: "Sofía",
        body: "¿A qué hora nos llamamos?",
      }),
    );
    await settle(ctx);
    expect(sender.sent.map((s) => s.target.endpoint)).toEqual([
      "https://push.example/ana",
    ]);
    expect(sender.sent[0]?.payload.title).toBe("Nuevo mensaje de Sofía");
    expect(sender.sent[0]?.payload.body).toBe("¿A qué hora nos llamamos?");

    // Unassigned -> both Ana and Bruno get notified.
    sender.sent.length = 0;
    await db.thread.update({
      where: { id: thread.id },
      data: { assignedToId: null },
    });
    await recordInboundMessage(
      ctx,
      inbound("PNID-2", {
        from: "59899555666",
        profileName: "Sofía",
        body: "Confirmo para las 15",
      }),
    );
    await settle(ctx);
    expect(sender.sent.map((s) => s.target.endpoint).sort()).toEqual([
      "https://push.example/ana",
      "https://push.example/bruno",
    ]);

    // Assigned to archived Ana -> falls back to active Bruno.
    sender.sent.length = 0;
    await db.operator.update({
      where: { id: opAna.id },
      data: { archivedAt: new Date() },
    });
    await db.thread.update({
      where: { id: thread.id },
      data: { assignedToId: opAna.id },
    });
    await recordInboundMessage(
      ctx,
      inbound("PNID-2", {
        from: "59899555666",
        profileName: "Sofía",
        body: "¿Recibieron el mensaje?",
      }),
    );
    await settle(ctx);
    expect(sender.sent.map((s) => s.target.endpoint)).toEqual([
      "https://push.example/bruno",
    ]);
  });

  it("sends new_lead pushes only when opted in, for WhatsApp and form leads, and prunes gone endpoints", async () => {
    const company = await createCompany(db, {
      slug: "pasoreal",
      name: "Paso Real",
      phoneNumberId: "PNID-3",
    });
    await db.operator.create({
      data: {
        companyId: company.id,
        email: "ana@example.com",
        pushPreferences: {
          needsHuman: true,
          handedOff: true,
          pausedReply: true,
          newLead: true,
        },
      },
    });
    await db.pushSubscription.createMany({
      data: [
        {
          userEmail: "ana@example.com",
          endpoint: "https://push.example/ana-ok",
          p256dh: "k1",
          auth: "a1",
        },
        {
          userEmail: "ana@example.com",
          endpoint: "https://push.example/ana-stale",
          p256dh: "k2",
          auth: "a2",
        },
      ],
    });

    const sender = fakePushSender({
      "https://push.example/ana-stale": { status: "gone", statusCode: 404 },
    });
    const ctx = createTestContext({ pushSender: sender });

    // WhatsApp new lead triggers push and prunes stale endpoint.
    const wa = await recordInboundMessage(
      ctx,
      inbound("PNID-3", {
        from: "59899777888",
        profileName: "Carlos",
        body: "Hola, consulto por logística",
      }),
    );
    await settle(ctx);
    expect(wa.status).toBe("recorded");
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.payload.title).toBe("Nuevo lead · Carlos");
    expect(sender.sent[0]?.payload.body).toBe("Hola, consulto por logística");

    const subsAfter = await db.pushSubscription.findMany();
    expect(subsAfter.map((s) => s.endpoint)).toEqual([
      "https://push.example/ana-ok",
    ]);

    // Second message on same unpaused thread does NOT trigger new_lead again.
    sender.sent.length = 0;
    await recordInboundMessage(
      ctx,
      inbound("PNID-3", {
        from: "59899777888",
        profileName: "Carlos",
        body: "Segundo mensaje",
      }),
    );
    await settle(ctx);
    expect(sender.sent).toHaveLength(0);

    // Form lead triggers new_lead once.
    const form = await createFormLead(ctx, {
      companySlug: "pasoreal",
      secret: "form-secret",
      body: { phone: "+59899888999", name: "Elena" },
    });
    await settle(ctx);
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.payload).toEqual({
      title: "Nuevo lead · Elena",
      body: "Llegó por formulario en Paso Real.",
      tag: `thread-${form.threadId}`,
      url: `/threads/${form.threadId}?company=${company.id}`,
    });
  });

  it("notifies operators on channel_unavailable and model failure with accurate body copy", async () => {
    const company = await createCompany(db, {
      slug: "altamira",
      name: "Altamira",
      phoneNumberId: "PNID-4",
    });
    await db.operator.create({
      data: { companyId: company.id, email: "ana@example.com" },
    });
    await db.pushSubscription.create({
      data: {
        userEmail: "ana@example.com",
        endpoint: "https://fcm.googleapis.com/fcm/send/ana-ops",
        p256dh: "k1",
        auth: "a1",
      },
    });

    const sender = fakePushSender();
    const failingChannelCtx = createTestContext({
      pushSender: sender,
      integrations: {
        channelFor: () => {
          throw new Error("missing kapso key");
        },
      },
    });
    const rec = await recordInboundMessage(
      failingChannelCtx,
      inbound("PNID-4", {
        from: "59899001122",
        profileName: "Valeria",
        body: "Hola",
      }),
    );
    expect(rec.status).toBe("recorded");
    if (rec.status !== "recorded") return;
    failingChannelCtx.replies.schedule(rec.threadId);
    await settle(failingChannelCtx);
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.payload.title).toBe("Valeria requiere asesor");
    expect(sender.sent[0]?.payload.body).toBe(
      "No se pudo enviar la respuesta en Altamira.",
    );

    // Model failure reports assistant error instead of "pidió hablar con una persona".
    sender.sent.length = 0;
    const modelFailCtx = createTestContext({ pushSender: sender });
    modelFailCtx.llm.push(new Error("anthropic 500"));
    const rec2 = await recordInboundMessage(
      modelFailCtx,
      inbound("PNID-4", {
        from: "59899002233",
        profileName: "Diego",
        body: "Consulta precios",
      }),
    );
    expect(rec2.status).toBe("recorded");
    if (rec2.status !== "recorded") return;
    modelFailCtx.replies.schedule(rec2.threadId);
    await settle(modelFailCtx);
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.payload.body).toBe(
      "El asistente no pudo responder en Altamira.",
    );
  });
});
