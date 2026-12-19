import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import {
  createCompany,
  createTestContext,
  resetDb,
  testDb,
} from "../support/harness.js";

const db = testDb();
let app: ReturnType<typeof createApp>;
let companyId: string;
let otherCompanyId: string;
const auth = { Authorization: "Bearer dev:operador@test.com" };

async function makeThread(
  company: string,
  phone: string,
  data: Record<string, unknown> = {},
) {
  return db.thread.create({
    data: {
      companyId: company,
      phone,
      waId: phone.slice(1),
      lastMessageAt: new Date(),
      ...data,
    },
  });
}

beforeEach(async () => {
  await resetDb();
  companyId = (await createCompany(db, { slug: "altamira" })).id;
  otherCompanyId = (await createCompany(db, { slug: "otra" })).id;
  await db.operator.create({ data: { email: "operador@test.com", companyId } });
  app = createApp(createTestContext());
});

describe("backoffice auth", () => {
  it("requires a login", async () => {
    await request(app).get("/internal/threads").expect(401);
    await request(app)
      .get("/internal/threads")
      .set({ Authorization: "Bearer nope" })
      .expect(403);
    await request(app)
      .get("/internal/threads")
      .set({ Authorization: "Bearer dev:unknown@test.com" })
      .expect(403);
  });

  it("tells the panel who is signed in", async () => {
    const response = await request(app)
      .get("/internal/me")
      .set(auth)
      .expect(200);
    expect(response.body).toEqual({
      operator: { email: "operador@test.com" },
      company: {
        id: expect.any(String),
        name: "altamira",
        slug: "altamira",
        assistantPaused: false,
        assistantPausedAt: null,
        assistantPausedByEmail: null,
      },
      companies: [
        {
          id: companyId,
          name: "altamira",
          slug: "altamira",
          assistantPaused: false,
        },
      ],
      platformAdmin: false,
      supportAccess: false,
    });
  });
});

describe("threads", () => {
  it("lists only the operator's company, newest activity first", async () => {
    await makeThread(companyId, "+59899000001", {
      lastMessageAt: new Date(Date.now() - 60_000),
    });
    await makeThread(companyId, "+59899000002");
    await makeThread(otherCompanyId, "+59899000003");
    const response = await request(app)
      .get("/internal/threads")
      .set(auth)
      .expect(200);
    expect(
      response.body.threads.map((thread: { phone: string }) => thread.phone),
    ).toEqual(["+59899000002", "+59899000001"]);
    expect(response.body.nextCursor).toBeNull();
  });

  it("filters by lead stage and by bot activity, with counts that add up to the total", async () => {
    await makeThread(companyId, "+59899000001", { state: "qualify" });
    await makeThread(companyId, "+59899000002", {
      state: "handoff",
      stage: "to_contact",
    });
    await makeThread(companyId, "+59899000003", {
      state: "handoff",
      stage: "to_contact",
      needsHuman: true,
    });
    await makeThread(companyId, "+59899000004", {
      state: "answer",
      stage: "contacted",
      paused: true,
    });
    await makeThread(companyId, "+59899000005", {
      state: "closed",
      stage: "not_interested",
    });

    const summary = await request(app)
      .get("/internal/threads/summary")
      .set(auth)
      .expect(200);
    expect(summary.body).toEqual({
      total: 5,
      stages: {
        qualifying: 1,
        to_contact: 2,
        contacted: 1,
        not_interested: 1,
        disqualified: 0,
        no_response: 0,
      },
      bot: { active: 3, paused: 1, needs_human: 1 },
      mine: { all: 0, toContact: 0 },
      unassignedToContact: 2,
    });

    const phones = async (query: string) =>
      (
        await request(app)
          .get(`/internal/threads?${query}`)
          .set(auth)
          .expect(200)
      ).body.threads.map((thread: { phone: string }) => thread.phone);
    expect(await phones("stage=to_contact&bot=active")).toEqual([
      "+59899000002",
    ]);
    expect(await phones("bot=needs_human")).toEqual(["+59899000003"]);
    expect(await phones("bot=paused")).toEqual(["+59899000004"]);
    expect(await phones("stage=not_interested")).toEqual(["+59899000005"]);
  });

  it("searches by name or phone digits", async () => {
    await makeThread(companyId, "+59899000001", { name: "Martina" });
    await makeThread(companyId, "+59899777002", { name: "Diego" });
    const byName = await request(app)
      .get("/internal/threads?search=mart")
      .set(auth)
      .expect(200);
    expect(byName.body.threads).toHaveLength(1);
    const byPhone = await request(app)
      .get("/internal/threads?search=099 777")
      .set(auth)
      .expect(200);
    expect(
      byPhone.body.threads.map((thread: { name: string }) => thread.name),
    ).toEqual(["Diego"]);
  });

  it("pages with a cursor", async () => {
    for (let index = 0; index < 3; index += 1) {
      await makeThread(companyId, `+5989900000${index}`, {
        lastMessageAt: new Date(Date.now() - index * 1000),
      });
    }
    const first = await request(app)
      .get("/internal/threads?limit=2")
      .set(auth)
      .expect(200);
    expect(first.body.threads).toHaveLength(2);
    const second = await request(app)
      .get(`/internal/threads?limit=2&cursor=${first.body.nextCursor}`)
      .set(auth)
      .expect(200);
    expect(
      second.body.threads.map((thread: { phone: string }) => thread.phone),
    ).toEqual(["+59899000002"]);
    expect(second.body.nextCursor).toBeNull();
  });

  it("returns a thread with its messages, but never another company's", async () => {
    const mine = await makeThread(companyId, "+59899000001");
    await db.message.create({
      data: {
        companyId,
        threadId: mine.id,
        direction: "inbound",
        type: "text",
        body: "Hola",
      },
    });
    const theirs = await makeThread(otherCompanyId, "+59899000002");

    const response = await request(app)
      .get(`/internal/threads/${mine.id}`)
      .set(auth)
      .expect(200);
    expect(response.body.messages).toMatchObject([
      { direction: "inbound", body: "Hola" },
    ]);
    expect(response.body.thread.crm.status).toBe("none");

    await request(app)
      .get(`/internal/threads/${theirs.id}`)
      .set(auth)
      .expect(404);
    await request(app)
      .post(`/internal/threads/${theirs.id}/pause`)
      .set(auth)
      .expect(404);
    await request(app)
      .delete(`/internal/threads/${theirs.id}`)
      .set(auth)
      .expect(404);
    expect(await db.thread.count({ where: { id: theirs.id } })).toBe(1);
  });

  it("pauses and resumes the bot", async () => {
    const thread = await makeThread(companyId, "+59899000001", {
      state: "answer",
    });
    await db.message.create({
      data: {
        companyId,
        threadId: thread.id,
        direction: "inbound",
        type: "text",
        body: "Hola",
      },
    });
    const paused = await request(app)
      .post(`/internal/threads/${thread.id}/pause`)
      .set(auth)
      .expect(200);
    expect(paused.body.thread).toMatchObject({ paused: true, state: "answer" });
    expect(await db.message.count({ where: { handledAt: null } })).toBe(0);

    const resumed = await request(app)
      .post(`/internal/threads/${thread.id}/resume`)
      .set(auth)
      .expect(200);
    expect(resumed.body.thread).toMatchObject({
      paused: false,
      pausedAt: null,
      state: "answer",
    });
  });

  it("clears the needs-human flag", async () => {
    const thread = await makeThread(companyId, "+59899000001", {
      needsHuman: true,
      needsHumanReason: "lead_needs_human",
    });
    const response = await request(app)
      .post(`/internal/threads/${thread.id}/clear-needs-human`)
      .set(auth)
      .expect(200);
    expect(response.body.thread).toMatchObject({
      needsHuman: false,
      needsHumanReason: null,
    });
  });

  it("retries a failed CRM write on demand", async () => {
    const thread = await makeThread(companyId, "+59899000001", {
      state: "closed",
      crmPendingAction: "close",
      crmAttempts: 12,
      crmLastError: "HubSpot returned 503",
    });
    const before = await request(app)
      .get(`/internal/threads/${thread.id}`)
      .set(auth)
      .expect(200);
    expect(before.body.thread.crm).toMatchObject({
      status: "failed",
      retriesExhausted: true,
    });

    const response = await request(app)
      .post(`/internal/threads/${thread.id}/crm-sync`)
      .set(auth)
      .expect(200);
    expect(response.body.thread.crm).toMatchObject({
      status: "synced",
      contactId: "fake-contact-1",
      lastError: null,
    });
    await request(app)
      .post(`/internal/threads/${thread.id}/crm-sync`)
      .set(auth)
      .expect(400);
  });

  it("deletes a lead's thread and messages on request", async () => {
    const thread = await makeThread(companyId, "+59899000001");
    await db.message.create({
      data: {
        companyId,
        threadId: thread.id,
        direction: "inbound",
        type: "text",
        body: "x",
      },
    });
    await request(app)
      .delete(`/internal/threads/${thread.id}`)
      .set(auth)
      .expect(204);
    expect(await db.thread.count()).toBe(0);
    expect(await db.message.count()).toBe(0);
  });

  it("returns and searches BSUID-only threads by username or BSUID", async () => {
    const bsuidThread = await db.thread.create({
      data: {
        companyId,
        phone: null,
        waId: null,
        bsuid: "CO.1602439504987482",
        username: "n.c__17",
        lastMessageAt: new Date(),
      },
    });
    await makeThread(companyId, "+59899000001", { name: "Ana" });

    const byAtHandle = await request(app)
      .get("/internal/threads?search=%40n.c__17")
      .set(auth)
      .expect(200);
    expect(byAtHandle.body.threads).toHaveLength(1);
    expect(byAtHandle.body.threads[0]).toMatchObject({
      id: bsuidThread.id,
      phone: null,
      bsuid: "CO.1602439504987482",
      username: "n.c__17",
    });

    const byBsuid = await request(app)
      .get("/internal/threads?search=CO.160243")
      .set(auth)
      .expect(200);
    expect(byBsuid.body.threads.map((t: { id: string }) => t.id)).toEqual([
      bsuidThread.id,
    ]);
  });

  it("sets lastOutboundFailed from the latest non-imported outbound message", async () => {
    const t0 = new Date("2026-12-17T10:00:00.000Z");
    const t1 = new Date("2026-12-17T10:05:00.000Z");
    const t2 = new Date("2026-12-17T10:10:00.000Z");

    const failedThread = await makeThread(companyId, "+59899000010", {
      lastMessageAt: t1,
    });
    await db.message.create({
      data: {
        companyId,
        threadId: failedThread.id,
        direction: "outbound",
        type: "text",
        body: "No salió",
        status: "failed",
        imported: false,
        sentAt: t1,
      },
    });

    const importedOnlyThread = await makeThread(companyId, "+59899000011", {
      lastMessageAt: t0,
    });
    await db.message.create({
      data: {
        companyId,
        threadId: importedOnlyThread.id,
        direction: "outbound",
        type: "text",
        body: "Importado fallido",
        status: "failed",
        imported: true,
        sentAt: t0,
      },
    });

    const first = await request(app)
      .get("/internal/threads")
      .set(auth)
      .expect(200);
    const byId = new Map(
      (
        first.body.threads as Array<{ id: string; lastOutboundFailed: boolean }>
      ).map((t) => [t.id, t.lastOutboundFailed]),
    );
    expect(byId.get(failedThread.id)).toBe(true);
    expect(byId.get(importedOnlyThread.id)).toBe(false);

    // Single-thread endpoint also reports lastOutboundFailed.
    const detail = await request(app)
      .get(`/internal/threads/${failedThread.id}`)
      .set(auth)
      .expect(200);
    expect(detail.body.thread.lastOutboundFailed).toBe(true);

    // A newer inbound message does not clear lastOutboundFailed.
    await db.message.create({
      data: {
        companyId,
        threadId: failedThread.id,
        direction: "inbound",
        type: "text",
        body: "Hola, siguen ahí?",
        sentAt: new Date("2026-12-17T10:07:00.000Z"),
      },
    });
    const afterInbound = await request(app)
      .get(`/internal/threads/${failedThread.id}`)
      .set(auth)
      .expect(200);
    expect(afterInbound.body.thread.lastOutboundFailed).toBe(true);

    // A later successful outbound message clears lastOutboundFailed.
    await db.message.create({
      data: {
        companyId,
        threadId: failedThread.id,
        direction: "outbound",
        type: "text",
        body: "Ahora sí salió",
        status: "sent",
        imported: false,
        sentAt: t2,
      },
    });

    const after = await request(app)
      .get("/internal/threads")
      .set(auth)
      .expect(200);
    const updated = (
      after.body.threads as Array<{ id: string; lastOutboundFailed: boolean }>
    ).find((t) => t.id === failedThread.id);
    expect(updated?.lastOutboundFailed).toBe(false);

    const detailAfter = await request(app)
      .get(`/internal/threads/${failedThread.id}`)
      .set(auth)
      .expect(200);
    expect(detailAfter.body.thread.lastOutboundFailed).toBe(false);
  });

  it("rejects bad input", async () => {
    await request(app)
      .get("/internal/threads?stage=bogus")
      .set(auth)
      .expect(400);
    await request(app).get("/internal/threads?bot=bogus").set(auth).expect(400);
    await request(app).get("/internal/threads?limit=500").set(auth).expect(400);
  });
});
