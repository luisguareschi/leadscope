import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { recordInboundMessage } from "../../src/conversation/inbound.js";
import { processThread } from "../../src/conversation/process-thread.js";
import {
  createCompany,
  createTestContext,
  inbound,
  resetDb,
  settle,
  testDb,
  type TestContext,
} from "../support/harness.js";

const db = testDb();
let ctx: TestContext;
let app: ReturnType<typeof createApp>;
let companyId: string;
let otherCompanyId: string;
let pnid: string;
let ana: string;

const asAna = { Authorization: "Bearer dev:ana@altamira.uy" };
const asBruno = { Authorization: "Bearer dev:bruno@altamira.uy" };
const asOther = { Authorization: "Bearer dev:operador@otra.uy" };
const admin = { Authorization: "Bearer dev:admin@example.com" };

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

async function makeThread(data: Record<string, unknown> = {}) {
  return db.thread.create({
    data: {
      companyId,
      phone: "+59899111222",
      waId: "59899111222",
      name: "Ana Lead",
      lastInboundAt: hoursAgo(1),
      lastMessageAt: hoursAgo(1),
      lastMessagePreview: "Hola",
      ...data,
    },
  });
}

function addNote(
  threadId: string,
  body: unknown,
  as: Record<string, string> = asAna,
) {
  return request(app)
    .post(`/internal/threads/${threadId}/notes`)
    .set(as)
    .send({ body });
}

function editNote(
  threadId: string,
  noteId: string,
  body: unknown,
  as: Record<string, string> = asAna,
) {
  return request(app)
    .patch(`/internal/threads/${threadId}/notes/${noteId}`)
    .set(as)
    .send({ body });
}

function deleteNote(
  threadId: string,
  noteId: string,
  as: Record<string, string> = asAna,
) {
  return request(app)
    .delete(`/internal/threads/${threadId}/notes/${noteId}`)
    .set(as);
}

function editLead(
  threadId: string,
  body: object,
  as: Record<string, string> = asAna,
) {
  return request(app).patch(`/internal/threads/${threadId}`).set(as).send(body);
}

async function receive(body: string, profileName = "Ana") {
  const result = await recordInboundMessage(
    ctx,
    inbound(pnid, { body, profileName }),
  );
  if (result.status !== "recorded") throw new Error(result.status);
  return result.threadId;
}

beforeEach(async () => {
  await resetDb();
  const company = await createCompany(db, {
    slug: "altamira",
    name: "Altamira",
  });
  companyId = company.id;
  pnid = company.whatsappPhoneNumberId!;
  otherCompanyId = (await createCompany(db, { slug: "otra" })).id;
  ana = (
    await db.operator.create({ data: { email: "ana@altamira.uy", companyId } })
  ).id;
  await db.operator.create({ data: { email: "bruno@altamira.uy", companyId } });
  await db.operator.create({
    data: { email: "operador@otra.uy", companyId: otherCompanyId },
  });
  ctx = createTestContext({
    env: { PLATFORM_ADMIN_EMAILS: "admin@example.com" },
  });
  app = createApp(ctx);
});

describe("internal notes", () => {
  it("adds a note without touching the thread, even after the reply window closed", async () => {
    const lastMessageAt = hoursAgo(30);
    const thread = await makeThread({
      lastInboundAt: lastMessageAt,
      lastMessageAt,
      lastMessagePreview: "Gracias",
    });
    const response = await addNote(
      thread.id,
      "  Llamó por teléfono, prefiere la tarde.  ",
    ).expect(201);

    expect(response.body.note).toEqual({
      id: expect.any(String),
      body: "Llamó por teléfono, prefiere la tarde.",
      author: { email: "ana@altamira.uy", support: false },
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect(
      await db.threadNote.findUniqueOrThrow({
        where: { id: response.body.note.id },
      }),
    ).toMatchObject({ companyId, threadId: thread.id, authorId: ana });
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({
      paused: false,
      needsHuman: false,
      assignedToId: null,
      lastMessageAt,
      lastMessagePreview: "Gracias",
      crmPendingAction: null,
    });
    expect(await db.message.count()).toBe(0);
    expect(ctx.integrations.fakes.channel.sent).toHaveLength(0);
  });

  it("lists notes oldest first in the thread view", async () => {
    const thread = await makeThread();
    const first = await addNote(thread.id, "Primera").expect(201);
    const second = await addNote(thread.id, "Segunda", asBruno).expect(201);
    await db.threadNote.create({
      data: {
        companyId,
        threadId: thread.id,
        body: "Más vieja",
        authorEmail: "ana@altamira.uy",
        createdAt: hoursAgo(5),
      },
    });

    const detail = await request(app)
      .get(`/internal/threads/${thread.id}`)
      .set(asAna)
      .expect(200);
    expect(
      detail.body.notes.map((note: { body: string }) => note.body),
    ).toEqual(["Más vieja", "Primera", "Segunda"]);
    expect(detail.body.notes.slice(1)).toMatchObject([
      { id: first.body.note.id, author: { email: "ana@altamira.uy" } },
      { id: second.body.note.id, author: { email: "bruno@altamira.uy" } },
    ]);
  });

  it("never reaches the model or HubSpot", async () => {
    const threadId = await receive("Hola, busco un 2 dormitorios");
    await addNote(threadId, "NOTA-SECRETA: es primo del gerente").expect(201);
    ctx.llm.push({ reply: "¡Hola! ¿Con qué presupuesto contás?" });
    await expect(processThread(ctx, threadId)).resolves.toBe("replied");
    await settle(ctx);

    const call = ctx.llm.calls[0]!;
    expect(JSON.stringify(call.messages)).not.toContain("NOTA-SECRETA");
    expect(call.system).not.toContain("NOTA-SECRETA");
    const contact = ctx.integrations.fakes.crm.contacts.get("+59899111222");
    expect(contact?.lead.summary).toContain("Hola, busco un 2 dormitorios");
    expect(contact?.lead.summary).not.toContain("NOTA-SECRETA");
  });

  it("lets the author edit and delete their note", async () => {
    const thread = await makeThread();
    const created = await addNote(thread.id, "Borrador").expect(201);
    const noteId = created.body.note.id;

    const edited = await editNote(thread.id, noteId, "  Versión final ").expect(
      200,
    );
    expect(edited.body.note).toMatchObject({
      id: noteId,
      body: "Versión final",
      author: { email: "ana@altamira.uy", support: false },
      createdAt: created.body.note.createdAt,
    });
    expect(
      new Date(edited.body.note.updatedAt).getTime(),
    ).toBeGreaterThanOrEqual(new Date(created.body.note.createdAt).getTime());

    await deleteNote(thread.id, noteId).expect(204);
    expect(await db.threadNote.count()).toBe(0);

    // Author check matches email case-insensitively (and survives the operator row being removed).
    const mixedCase = await db.threadNote.create({
      data: {
        companyId,
        threadId: thread.id,
        body: "De Ana con mayúsculas",
        authorEmail: "Ana@Altamira.UY",
      },
    });
    await editNote(thread.id, mixedCase.id, "Actualizada").expect(200);
    await deleteNote(thread.id, mixedCase.id).expect(204);
    expect(await db.threadNote.count()).toBe(0);
  });

  it("refuses another operator who did not write the note", async () => {
    const thread = await makeThread();
    const created = await addNote(thread.id, "De Ana").expect(201);
    const noteId = created.body.note.id;

    const edit = await editNote(thread.id, noteId, "De Bruno", asBruno).expect(
      403,
    );
    expect(edit.body.error).toMatchObject({
      code: "not_note_author",
      message: "Solo quien escribió la nota puede editarla.",
    });
    const remove = await deleteNote(thread.id, noteId, asBruno).expect(403);
    expect(remove.body.error).toMatchObject({
      code: "not_note_author",
      message: "Solo quien escribió la nota puede eliminarla.",
    });
    expect(
      await db.threadNote.findUniqueOrThrow({ where: { id: noteId } }),
    ).toMatchObject({ body: "De Ana" });
  });

  it("lets a platform admin in support access write, edit, and delete any note, audited", async () => {
    const thread = await makeThread();
    const support = { ...admin, "X-Company-Id": companyId };
    const own = await addNote(thread.id, "Nota de soporte", support).expect(
      201,
    );
    expect(own.body.note.author).toEqual({
      email: "admin@example.com",
      support: true,
    });
    expect(
      await db.threadNote.findUniqueOrThrow({
        where: { id: own.body.note.id },
      }),
    ).toMatchObject({ authorId: null, authorSupport: true });

    const anas = await addNote(thread.id, "De Ana").expect(201);
    const noteId = anas.body.note.id;
    await editNote(thread.id, noteId, "Corregida por soporte", support).expect(
      200,
    );
    expect(
      await db.threadNote.findUniqueOrThrow({ where: { id: noteId } }),
    ).toMatchObject({
      body: "Corregida por soporte",
      authorEmail: "ana@altamira.uy",
    });
    await deleteNote(thread.id, noteId, support).expect(204);
    expect(await db.threadNote.count()).toBe(1);

    await vi.waitFor(async () => {
      const audit = await db.adminAuditEntry.findMany({
        orderBy: { createdAt: "asc" },
      });
      expect(audit.map((entry) => [entry.action, entry.status])).toEqual([
        [`POST /internal/threads/${thread.id}/notes`, 201],
        [`PATCH /internal/threads/${thread.id}/notes/${noteId}`, 200],
        [`DELETE /internal/threads/${thread.id}/notes/${noteId}`, 204],
      ]);
    });
  });

  it("never reaches another company's thread or note", async () => {
    const thread = await makeThread();
    const created = await addNote(thread.id, "Privada").expect(201);
    const noteId = created.body.note.id;

    const add = await addNote(thread.id, "Intruso", asOther).expect(404);
    expect(add.body.error.message).toBe("Conversación no encontrada");
    const edit = await editNote(thread.id, noteId, "Intruso", asOther).expect(
      404,
    );
    expect(edit.body.error.message).toBe("Nota no encontrada");
    await deleteNote(thread.id, noteId, asOther).expect(404);

    // The note's id under another thread of the same company is not found either.
    const otherThread = await makeThread({
      phone: "+59899000002",
      waId: "59899000002",
    });
    await editNote(otherThread.id, noteId, "Otro hilo").expect(404);
    await deleteNote(otherThread.id, noteId).expect(404);
    expect(
      await db.threadNote.findUniqueOrThrow({ where: { id: noteId } }),
    ).toMatchObject({ body: "Privada" });
  });

  it("rejects an empty or overlong note", async () => {
    const thread = await makeThread();
    for (const body of ["", "   ", "x".repeat(4001), 42, undefined]) {
      const response = await addNote(thread.id, body).expect(400);
      expect(response.body.error.code).toBe("invalid_input");
    }
    await request(app)
      .post(`/internal/threads/${thread.id}/notes`)
      .set(asAna)
      .send({ body: "Hola", pinned: true })
      .expect(400);
    await addNote(thread.id, "x".repeat(4000)).expect(201);

    const created = await addNote(thread.id, "Ok").expect(201);
    await editNote(thread.id, created.body.note.id, "  ").expect(400);
    await editNote(thread.id, created.body.note.id, "x".repeat(4001)).expect(
      400,
    );
  });

  it("goes away with its thread", async () => {
    const thread = await makeThread();
    await addNote(thread.id, "Uno").expect(201);
    await addNote(thread.id, "Dos").expect(201);
    await request(app)
      .delete(`/internal/threads/${thread.id}`)
      .set(asAna)
      .expect(204);
    expect(await db.threadNote.count()).toBe(0);
  });
});

describe("editing the lead", () => {
  it("updates the name, email, and call time without moving the stage or the bot", async () => {
    const thread = await makeThread({
      stage: "to_contact",
      state: "handoff",
      handedOffAt: hoursAgo(2),
      paused: true,
      assignedToId: ana,
    });
    const response = await editLead(thread.id, {
      name: "  Ana María Pérez ",
      email: " ana.perez@example.com ",
      callTime: "Mañana a las 10",
    }).expect(200);

    expect(response.body.thread).toMatchObject({
      id: thread.id,
      name: "Ana María Pérez",
      email: "ana.perez@example.com",
      callTime: "Mañana a las 10",
      stage: "to_contact",
      state: "handoff",
      paused: true,
      needsHuman: false,
      assignee: { id: ana },
    });
    expect(response.body.fields.map((f: { key: string }) => f.key)).toEqual([
      "interest",
      "budget",
      "knowsProjects",
    ]);
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({
      name: "Ana María Pérez",
      email: "ana.perez@example.com",
      callTime: "Mañana a las 10",
      stage: "to_contact",
      state: "handoff",
      handedOffAt: thread.handedOffAt,
      stageChangedAt: null,
      paused: true,
      assignedToId: ana,
    });

    const cleared = await editLead(thread.id, {
      name: "",
      email: null,
      callTime: "  ",
    }).expect(200);
    expect(cleared.body.thread).toMatchObject({
      name: null,
      email: null,
      callTime: null,
    });
  });

  it("patches collected values key by key, including keys the config no longer has", async () => {
    const thread = await makeThread({
      collected: {
        interest: "2 dormitorios",
        budget: "USD 100k",
        zona: "Pocitos",
      },
    });

    const patched = await editLead(thread.id, {
      collected: { budget: " USD 150k ", knowsProjects: "Sí" },
    }).expect(200);
    expect(patched.body.thread.collected).toEqual({
      interest: "2 dormitorios",
      budget: "USD 150k",
      zona: "Pocitos",
      knowsProjects: "Sí",
    });
    expect(patched.body.fields).toEqual([
      {
        key: "interest",
        name: "Interés",
        required: true,
        value: "2 dormitorios",
      },
      { key: "budget", name: "Presupuesto", required: true, value: "USD 150k" },
      {
        key: "knowsProjects",
        name: "Conoce los proyectos",
        required: true,
        value: "Sí",
      },
      { key: "zona", name: "zona", required: null, value: "Pocitos" },
    ]);

    await editLead(thread.id, { collected: { zona: "Carrasco" } }).expect(200);
    const cleared = await editLead(thread.id, {
      collected: { interest: null, budget: "", zona: null },
    }).expect(200);
    expect(cleared.body.thread.collected).toEqual({ knowsProjects: "Sí" });
    expect(
      (await db.thread.findUniqueOrThrow({ where: { id: thread.id } }))
        .collected,
    ).toEqual({ knowsProjects: "Sí" });

    // Once cleared, a key the config does not have cannot come back.
    const gone = await editLead(thread.id, {
      collected: { zona: "Carrasco" },
    }).expect(400);
    expect(gone.body.error.code).toBe("invalid_collect_key");
    const unknown = await editLead(thread.id, {
      collected: { colorFavorito: "Azul" },
    }).expect(400);
    expect(unknown.body.error).toMatchObject({
      code: "invalid_collect_key",
      message: "El campo indicado no existe en esta empresa.",
    });
    const protoKey = await editLead(thread.id, {
      collected: { toString: "valor" },
    }).expect(400);
    expect(protoKey.body.error.code).toBe("invalid_collect_key");
  });

  it("keeps a person's edit made while a bot turn is answering, and the turn's own values", async () => {
    const threadId = await receive("Busco un 2 dormitorios");
    await db.thread.update({
      where: { id: threadId },
      data: { collected: { budget: "USD 100k" }, callTime: "De mañana" },
    });
    ctx.llm.push(async () => {
      // The advisor fixes the budget and clears the call time while the model is answering.
      await editLead(threadId, {
        collected: { budget: "USD 150k" },
        callTime: null,
      }).expect(200);
      return {
        reply: "¡Perfecto!",
        collected: { interest: "2 dormitorios" },
      };
    });
    await expect(processThread(ctx, threadId)).resolves.toBe("replied");

    const saved = await db.thread.findUniqueOrThrow({
      where: { id: threadId },
    });
    expect(saved.collected).toEqual({
      budget: "USD 150k",
      interest: "2 dormitorios",
    });
    expect(saved.callTime).toBeNull();
  });

  it("rejects invalid input", async () => {
    const thread = await makeThread();
    for (const body of [
      { email: "no-es-un-email" },
      { email: `${"a".repeat(245)}@example.com` },
      { name: "x".repeat(161) },
      { callTime: "x".repeat(201) },
      { collected: { interest: "x".repeat(501) } },
      { name: 42 },
      { stage: "contacted" },
      { collected: ["interest"] },
    ]) {
      const response = await editLead(thread.id, body).expect(400);
      expect(response.body.error.code).toBe("invalid_input");
    }
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({ name: "Ana Lead", email: null, stage: "qualifying" });
  });

  it("never edits another company's thread", async () => {
    const thread = await makeThread();
    const response = await editLead(thread.id, { name: "X" }, asOther).expect(
      404,
    );
    expect(response.body.error.message).toBe("Conversación no encontrada");
    expect(
      (await db.thread.findUniqueOrThrow({ where: { id: thread.id } })).name,
    ).toBe("Ana Lead");
  });

  it("rewrites the HubSpot contact when something changed, and only then", async () => {
    const thread = await makeThread({
      crmContactId: "fake-contact-1",
      crmSyncedAt: hoursAgo(1),
      collected: { interest: "2 dormitorios" },
    });
    await editLead(thread.id, {
      name: "Ana María",
      email: "ana@example.com",
      collected: { budget: "USD 120k" },
    }).expect(200);
    await ctx.crm.drain();
    const lead = ctx.integrations.fakes.crm.contacts.get("+59899111222")?.lead;
    expect(lead).toMatchObject({ name: "Ana María", email: "ana@example.com" });
    expect(lead?.summary).toContain("Presupuesto: USD 120k");
    expect(lead?.summary).toContain("Interés: 2 dormitorios");
    const synced = await db.thread.findUniqueOrThrow({
      where: { id: thread.id },
    });
    expect(synced.crmPendingAction).toBeNull();

    // The same values again change nothing, so nothing is queued.
    await editLead(thread.id, {
      name: "Ana María",
      email: "ana@example.com",
      collected: { budget: "USD 120k" },
    }).expect(200);
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({
      crmPendingAction: null,
      crmRequestVersion: synced.crmRequestVersion,
    });

    // Preserves an already-pending handoff action rather than downgrading it to update.
    await db.thread.update({
      where: { id: thread.id },
      data: {
        crmPendingAction: "handoff",
        crmNextAttemptAt: new Date(Date.now() + 3_600_000),
      },
    });
    const schedule = vi.spyOn(ctx.crm, "schedule").mockImplementation(() => {});
    try {
      await editLead(thread.id, { callTime: "Viernes 15hs" }).expect(200);
      expect(
        await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
      ).toMatchObject({
        callTime: "Viernes 15hs",
        crmPendingAction: "handoff",
      });
      expect(schedule).toHaveBeenCalledWith(thread.id);
    } finally {
      schedule.mockRestore();
    }
  });

  it("queues nothing for HubSpot while the company has it off", async () => {
    await db.company.update({
      where: { id: companyId },
      data: { hubspotEnabled: false },
    });
    const thread = await makeThread();
    await editLead(thread.id, { name: "Ana María" }).expect(200);
    await ctx.crm.drain();
    expect(
      await db.thread.findUniqueOrThrow({ where: { id: thread.id } }),
    ).toMatchObject({
      name: "Ana María",
      crmPendingAction: null,
      crmRequestVersion: 0,
    });
    expect(ctx.integrations.fakes.crm.contacts.size).toBe(0);
  });

  it("keeps an edited name when the lead writes again", async () => {
    const threadId = await receive("Hola", "Ana");
    await settle(ctx);
    await editLead(threadId, { name: "Ana María Pérez" }).expect(200);
    await receive("¿Siguen ahí?", "Ana");
    expect(
      (await db.thread.findUniqueOrThrow({ where: { id: threadId } })).name,
    ).toBe("Ana María Pérez");

    // A thread with no name still takes the WhatsApp profile name.
    await editLead(threadId, { name: null }).expect(200);
    await receive("Hola de nuevo", "Ana P.");
    expect(
      (await db.thread.findUniqueOrThrow({ where: { id: threadId } })).name,
    ).toBe("Ana P.");
    await settle(ctx);
  });

  it("finds the thread by its edited email", async () => {
    const thread = await makeThread();
    await makeThread({
      phone: "+59899000002",
      waId: "59899000002",
      name: "Otro",
    });
    await editLead(thread.id, { email: "ana.perez@example.com" }).expect(200);
    const response = await request(app)
      .get("/internal/threads")
      .query({ search: "PEREZ@example" })
      .set(asAna)
      .expect(200);
    expect(response.body.threads.map((t: { id: string }) => t.id)).toEqual([
      thread.id,
    ]);
  });
});
