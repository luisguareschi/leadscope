import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordInboundMessage } from "../../src/conversation/inbound.js";
import { processThread } from "../../src/conversation/process-thread.js";
import { sweepOnce } from "../../src/conversation/sweeper.js";
import { withThreadLease } from "../../src/conversation/thread-lease.js";
import { changeThreadStage } from "../../src/features/threads/change-stage.service.js";
import type { Crm, CrmLead } from "../../src/integrations/crm/crm.js";
import { createIntegrations } from "../../src/integrations/registry.js";
import {
  ChannelError,
  FakeChannel,
} from "../../src/integrations/whatsapp/channel.js";
import {
  baseConfig,
  createCompany,
  createTestContext,
  inbound,
  resetDb,
  testDb,
  type TestContext,
  settle,
} from "../support/harness.js";
import { testEnv } from "../support/test-env.js";

let ctx: TestContext;
let pnid: string;

async function receive(
  body: string,
  overrides: Parameters<typeof inbound>[1] = {},
) {
  const result = await recordInboundMessage(
    ctx,
    inbound(pnid, { body, ...overrides }),
  );
  if (result.status !== "recorded")
    throw new Error(`not recorded: ${result.status}`);
  return result;
}

async function thread() {
  return testDb().thread.findFirstOrThrow({
    include: { messages: { orderBy: { sentAt: "asc" } } },
  });
}

beforeEach(async () => {
  await resetDb();
  const company = await createCompany(testDb());
  pnid = company.whatsappPhoneNumberId!;
  ctx = createTestContext();
});

afterEach(() => settle(ctx));

describe("inbound messages", () => {
  it("stores a new lead with an E.164 phone and their WhatsApp name", async () => {
    await receive("Hola");
    const saved = await thread();
    expect(saved).toMatchObject({
      phone: "+59899111222",
      waId: "59899111222",
      name: "Ana",
      state: "greeting",
    });
    expect(saved.messages).toHaveLength(1);
    expect(saved.lastMessagePreview).toBe("Hola");
  });

  it("ignores a second delivery of the same Meta message", async () => {
    const message = inbound(pnid, { body: "Hola" });
    await recordInboundMessage(ctx, message);
    await expect(recordInboundMessage(ctx, message)).resolves.toEqual({
      status: "duplicate",
    });
    expect(await testDb().message.count()).toBe(1);
  });

  it("does not create a thread for a phone number id with no company", async () => {
    await expect(
      recordInboundMessage(ctx, inbound("UNKNOWN")),
    ).resolves.toEqual({ status: "unknown_company" });
    expect(await testDb().thread.count()).toBe(0);
  });

  it("handles two first messages from the same lead arriving at once", async () => {
    const results = await Promise.all([receive("Hola"), receive("¿Están?")]);
    expect(new Set(results.map((result) => result.threadId)).size).toBe(1);
    expect(await testDb().message.count()).toBe(2);
  });

  it("stores and answers BSUID-only leads without phone collisions and reconciles phone later", async () => {
    const first = await receive("Hola quiero info", {
      from: null,
      bsuid: "CO.1602439504987482",
      username: "n.c__17",
      profileName: null,
    });
    const second = await receive("Buenas tardes", {
      from: null,
      bsuid: "UY.9999999999999999",
      username: "otro_user",
      profileName: "Lucía",
    });
    expect(first.threadId).not.toBe(second.threadId);

    ctx.llm.push({ reply: "¡Hola! ¿Qué propiedad estás buscando?" });
    await expect(processThread(ctx, first.threadId)).resolves.toBe("replied");
    expect(ctx.integrations.fakes.channel.sent).toMatchObject([
      {
        to: "CO.1602439504987482",
        recipient: "CO.1602439504987482",
        kind: "text",
        body: "¡Hola! ¿Qué propiedad estás buscando?",
      },
    ]);

    // Later the same BSUID lead also provides a phone number: reconciles into the same thread
    // and re-syncs HubSpot with the new phone number.
    await settle(ctx);
    const reconciled = await receive("Te paso mi número", {
      from: "573001234567",
      bsuid: "CO.1602439504987482",
      username: "n.c__17",
      profileName: "Nicolás",
    });
    expect(reconciled.threadId).toBe(first.threadId);
    await settle(ctx);
    const updated = await testDb().thread.findUniqueOrThrow({
      where: { id: first.threadId },
    });
    expect(updated).toMatchObject({
      phone: "+573001234567",
      waId: "573001234567",
      bsuid: "CO.1602439504987482",
      username: "n.c__17",
      name: "Nicolás",
    });
    expect(
      ctx.integrations.fakes.crm.contacts.get("+573001234567")?.lead,
    ).toMatchObject({
      phone: "+573001234567",
      bsuid: "CO.1602439504987482",
    });

    // If the same BSUID changes phone number later, phone and waId update to the new number.
    const changed = await receive("Cambié de chip", {
      from: "573009876543",
      bsuid: "CO.1602439504987482",
    });
    expect(changed.threadId).toBe(first.threadId);
    expect(
      await testDb().thread.findUniqueOrThrow({
        where: { id: first.threadId },
      }),
    ).toMatchObject({
      phone: "+573009876543",
      waId: "573009876543",
    });

    // Legacy phone-only thread later receives a BSUID: reconciles without creating a second thread.
    const legacy = await receive("Hola", {
      from: "59899111222",
      profileName: "Ana",
    });
    const linked = await receive("Sigo acá", {
      from: "59899111222",
      bsuid: "UY.1112223334445556",
      username: "ana.uy",
    });
    expect(linked.threadId).toBe(legacy.threadId);
    expect(
      await testDb().thread.findUniqueOrThrow({
        where: { id: legacy.threadId },
      }),
    ).toMatchObject({
      phone: "+59899111222",
      bsuid: "UY.1112223334445556",
      username: "ana.uy",
    });

    // If separate phone-only and BSUID-only threads already exist, arriving with both does not crash.
    const separatePhone = await receive("Hola desde tel", {
      from: "59899777888",
      profileName: "Split",
    });
    const separateBsuid = await receive("Hola desde bsuid", {
      from: null,
      bsuid: "UY.7777888899990000",
    });
    const mergedAttempt = await receive("Ambos ahora", {
      from: "59899777888",
      bsuid: "UY.7777888899990000",
    });
    expect(mergedAttempt.threadId).toBe(separateBsuid.threadId);
    expect(separatePhone.threadId).not.toBe(separateBsuid.threadId);

    // Concurrent first messages for a new BSUID lead land on one thread.
    const race = await Promise.all([
      receive("Uno", { from: null, bsuid: "CO.5555666677778888" }),
      receive("Dos", { from: null, bsuid: "CO.5555666677778888" }),
    ]);
    expect(new Set(race.map((r) => r.threadId)).size).toBe(1);
  });
});

describe("a bot turn", () => {
  it("answers a burst of messages with one reply and records model usage", async () => {
    const { threadId } = await receive("Hola");
    await receive("Busco 2 dormitorios para vivir");
    ctx.llm.push({
      reply: "¡Hola Ana! ¿Con qué presupuesto contás?",
      collected: { interest: "2 dormitorios para vivir" },
      summary: "- Busca 2 dormitorios para vivir.",
    });

    await expect(processThread(ctx, threadId)).resolves.toBe("replied");

    const saved = await thread();
    expect(saved.state).toBe("qualify");
    expect(saved.collected).toEqual({ interest: "2 dormitorios para vivir" });
    expect(saved.summary).toBe("- Busca 2 dormitorios para vivir.");
    expect(
      saved.messages
        .filter((m) => m.direction === "outbound")
        .map((m) => m.body),
    ).toEqual(["¡Hola Ana! ¿Con qué presupuesto contás?"]);
    expect(
      saved.messages.every(
        (m) => m.direction === "outbound" || m.handledAt !== null,
      ),
    ).toBe(true);
    expect(ctx.llm.calls).toHaveLength(1);
    expect(ctx.llm.calls[0]?.messages.at(-1)).toEqual({
      role: "user",
      content: "Hola\nBusco 2 dormitorios para vivir",
    });
    expect(ctx.integrations.fakes.channel.sent).toMatchObject([
      { to: "59899111222", kind: "text" },
    ]);
    expect(await testDb().llmUsage.count()).toBe(1);
  });

  it("drops an unsent reply and answers both messages when the lead writes while the model is thinking", async () => {
    const { threadId } = await receive("Hola");
    ctx.llm.push(
      async () => {
        await receive("Busco 2 dormitorios");
        return { reply: "¡Hola Ana! ¿En qué te puedo ayudar?" };
      },
      { reply: "¡Hola Ana! ¿Con qué presupuesto contás?" },
    );

    await expect(processThread(ctx, threadId)).resolves.toBe("replied");

    expect(ctx.integrations.fakes.channel.sent).toMatchObject([
      { kind: "text", body: "¡Hola Ana! ¿Con qué presupuesto contás?" },
    ]);
    expect(ctx.llm.calls).toHaveLength(2);
    expect(ctx.llm.calls[1]?.messages.at(-1)).toEqual({
      role: "user",
      content: "Hola\nBusco 2 dormitorios",
    });
    const saved = await thread();
    expect(
      saved.messages
        .filter((m) => m.direction === "inbound")
        .every((m) => m.handledAt !== null),
    ).toBe(true);
    expect(await testDb().llmUsage.count()).toBe(2);
  });

  it("asks the model again only once, leaving a later message for the next turn", async () => {
    const { threadId } = await receive("Uno");
    ctx.llm.push(
      async () => {
        await receive("Dos");
        return { reply: "Respuesta a uno." };
      },
      async () => {
        await receive("Tres");
        return { reply: "Respuesta a uno y dos." };
      },
    );

    await expect(processThread(ctx, threadId)).resolves.toBe("replied");

    expect(ctx.llm.calls).toHaveLength(2);
    expect(ctx.integrations.fakes.channel.sent).toMatchObject([
      { kind: "text", body: "Respuesta a uno y dos." },
    ]);
    const inboundMessages = (await thread()).messages.filter(
      (m) => m.direction === "inbound",
    );
    expect(inboundMessages.map((m) => [m.body, m.handledAt !== null])).toEqual([
      ["Uno", true],
      ["Dos", true],
      ["Tres", false],
    ]);
    expect(await testDb().llmUsage.count()).toBe(2);
  });

  it("does nothing when every message was already answered", async () => {
    const { threadId } = await receive("Hola");
    await processThread(ctx, threadId);
    await expect(processThread(ctx, threadId)).resolves.toBe("no_pending");
    expect(ctx.llm.calls).toHaveLength(1);
  });

  it("puts the uploaded knowledge text in the model's system prompt", async () => {
    const company = await testDb().company.findFirstOrThrow();
    await testDb().knowledgeFile.create({
      data: {
        companyId: company.id,
        name: "precios.csv",
        nameKey: "precios.csv",
        format: "csv",
        mimeType: "text/csv",
        sizeBytes: 10,
        sha256: "x",
        text: "Torre Sur;USD 150.000",
        charCount: 21,
      },
    });
    const { threadId } = await receive("¿Cuánto sale Torre Sur?");
    await processThread(ctx, threadId);
    expect(ctx.llm.calls[0]?.system).toContain('<document path="precios.csv"');
    expect(ctx.llm.calls[0]?.system).toContain("Torre Sur;USD 150.000");
  });

  it("stays quiet on a paused thread and treats its messages as handled", async () => {
    const { threadId } = await receive("Hola");
    await testDb().thread.update({
      where: { id: threadId },
      data: { paused: true },
    });
    const later = await receive("¿Hola?");
    expect(later.needsReply).toBe(false);
    await expect(processThread(ctx, threadId)).resolves.toBe("silenced");
    expect(ctx.llm.calls).toHaveLength(0);
    expect(await testDb().message.count({ where: { handledAt: null } })).toBe(
      0,
    );
  });

  it("asks the lead to type when only a voice note arrived, without calling the model", async () => {
    const { threadId } = await receive("", { type: "audio" });
    await processThread(ctx, threadId);
    expect(ctx.llm.calls).toHaveLength(0);
    expect((await thread()).messages.at(-1)?.body).toBe("¿Me lo escribís?");
  });

  it("falls back, waits for a person, and writes the CRM when the model fails", async () => {
    const { threadId } = await receive("Hola");
    ctx.llm.push(new Error("overloaded"));
    await processThread(ctx, threadId);
    await ctx.crm.drain();
    const saved = await thread();
    expect(saved.messages.at(-1)?.body).toBe("Te va a contactar un asesor.");
    expect(saved).toMatchObject({
      needsHuman: true,
      needsHumanReason: "model_failure: overloaded",
      crmPendingAction: null,
    });
    expect(saved.crmSyncedAt).not.toBeNull();
    expect(
      ctx.integrations.fakes.crm.contacts.get("+59899111222")?.lead.summary,
    ).toContain("Estado: Requiere atención de un asesor");
  });

  it("keeps the summary and fields on top of the transcript in HubSpot through the handoff", async () => {
    const { threadId } = await receive(
      "Busco 2 dormitorios, tengo 150 mil y no conozco los proyectos",
    );
    ctx.llm.push({
      reply: "¿Cuándo te puede llamar un asesor?",
      intent: "qualified",
      collected: {
        interest: "2 dormitorios",
        budget: "USD 150.000",
        knowsProjects: "No",
      },
      summary:
        "- Busca 2 dormitorios con USD 150.000.\n- No conoce los proyectos.",
    });
    await processThread(ctx, threadId);
    await ctx.crm.drain();
    expect((await thread()).state).toBe("handoff");
    expect(ctx.integrations.fakes.crm.contacts.size).toBe(1);

    await receive("Mañana a las 10");
    ctx.llm.push({
      reply: "Listo, te llaman mañana a las 10.",
      callTime: "Mañana a las 10",
      intent: "qualified",
      summary:
        "- Busca 2 dormitorios con USD 150.000.\n- No conoce los proyectos.\n- Pidió que lo llamen mañana a las 10.",
    });
    await processThread(ctx, threadId);
    await ctx.crm.drain();

    const saved = await thread();
    expect(saved).toMatchObject({
      state: "answer",
      stage: "to_contact",
      callTime: "Mañana a las 10",
      crmContactId: "fake-contact-1",
    });
    const summary =
      ctx.integrations.fakes.crm.contacts.get("+59899111222")?.lead.summary ??
      "";
    expect(summary).toContain("Estado: Derivado a asesor");
    expect(summary).toContain("Etapa: Por contactar");
    expect(summary).toContain("Contacto preferido: Mañana a las 10");
    // One property: the summary and the collected fields on top, then the transcript.
    const lines = summary.split("\n");
    const at = (line: string) => lines.indexOf(line);
    expect(at("Resumen:")).toBeGreaterThan(0);
    expect(lines[at("Resumen:") + 1]).toBe(
      "- Busca 2 dormitorios con USD 150.000.",
    );
    expect(
      lines.slice(at("Datos del lead:") + 1, at("Datos del lead:") + 4),
    ).toEqual([
      "Interés: 2 dormitorios",
      "Presupuesto: USD 150.000",
      "Conoce los proyectos: No",
    ]);
    expect(at("Resumen:")).toBeLessThan(at("Datos del lead:"));
    expect(at("Datos del lead:")).toBeLessThan(at("Conversación:"));
    expect(summary).toContain("Lead: Mañana a las 10");
  });

  it("keeps a handed-off lead in Por contactar when they write again, and the bot keeps answering", async () => {
    const qualifyAt = new Date(Date.now() - 10 * 60_000);
    const { threadId } = await receive(
      "Busco 2 dormitorios, tengo 150 mil y no conozco los proyectos",
      { sentAt: qualifyAt },
    );
    ctx.llm.push({
      reply: "¿Cuándo te puede llamar un asesor?",
      intent: "qualified",
      collected: {
        interest: "2 dormitorios",
        budget: "USD 150.000",
        knowsProjects: "No",
      },
    });
    await processThread(ctx, threadId);
    let saved = await thread();
    expect(saved).toMatchObject({ state: "handoff", stage: "to_contact" });
    expect(saved.handedOffAt).toEqual(qualifyAt);

    await receive("Mañana a las 10", {
      sentAt: new Date(Date.now() - 5 * 60_000),
    });
    ctx.llm.push({
      reply: "Listo, te llaman mañana a las 10.",
      callTime: "Mañana a las 10",
    });
    await processThread(ctx, threadId);

    await receive("¿Y la entrega para cuándo es?");
    ctx.llm.push({ reply: "La entrega es en diciembre de 2027." });
    await processThread(ctx, threadId);
    await receive("No me interesa más, gracias");
    ctx.llm.push({ reply: "Gracias por avisar.", intent: "not_interested" });
    await processThread(ctx, threadId);
    await ctx.crm.drain();

    saved = await thread();
    expect(saved.stage).toBe("to_contact");
    expect(saved.handedOffAt).toEqual(qualifyAt);
    expect(ctx.llm.calls.at(2)?.turnContext).toContain(
      "already with an advisor (preferred contact: Mañana a las 10)",
    );
    expect(saved.messages.at(-3)?.body).toBe(
      "La entrega es en diciembre de 2027.",
    );
    // HubSpot stays consistent with Por contactar instead of contradicting it with Cerrado.
    expect(
      ctx.integrations.fakes.crm.contacts.get("+59899111222")?.lead.summary,
    ).toContain("Estado: Derivado a asesor\nEtapa: Por contactar");
    expect(
      ctx.integrations.fakes.crm.contacts.get("+59899111222")?.lead.summary,
    ).not.toContain("Cerrado, sin interés");
  });

  it("does not let a turn overwrite Contactado set by a person while the model was answering", async () => {
    const { threadId } = await receive(
      "Busco 2 dormitorios, tengo 150 mil y no conozco los proyectos",
    );
    ctx.llm.push(async () => {
      await testDb().thread.update({
        where: { id: threadId },
        data: { stage: "contacted", contactedAt: new Date() },
      });
      return {
        reply: "¿Cuándo te puede llamar un asesor?",
        collected: {
          interest: "2 dormitorios",
          budget: "USD 150.000",
          knowsProjects: "No",
        },
      };
    });
    await processThread(ctx, threadId);
    expect((await thread()).stage).toBe("contacted");
  });

  it("keeps a stage a person picked during the turn, with its conversation step, even after a round trip", async () => {
    const { threadId } = await receive("Hola");
    ctx.llm.push({ reply: "¡Hola! ¿Qué estás buscando?" });
    await processThread(ctx, threadId);
    await receive(
      "Busco 2 dormitorios, tengo 150 mil y no conozco los proyectos",
    );
    const { companyId } = await thread();
    const vicky = {
      companyId,
      operatorId: null,
      actorEmail: "vicky@altamira.uy",
      support: false,
    };
    ctx.llm.push(async () => {
      // Out of the queue and back while the model answers: same stage, newer change.
      await changeThreadStage(ctx, vicky, threadId, "not_interested");
      await changeThreadStage(ctx, vicky, threadId, "qualifying");
      return {
        reply: "¿Cuándo te puede llamar un asesor?",
        collected: {
          interest: "2 dormitorios",
          budget: "USD 150.000",
          knowsProjects: "No",
        },
        summary: "- Busca 2 dormitorios",
      };
    });
    await processThread(ctx, threadId);
    const saved = await thread();
    expect(saved).toMatchObject({
      stage: "qualifying",
      state: "qualify",
      stageChangedByEmail: "vicky@altamira.uy",
      handedOffAt: null,
      summary: "- Busca 2 dormitorios",
      collected: { budget: "USD 150.000" },
    });
    expect(saved.messages.at(-1)?.body).toBe(
      "¿Cuándo te puede llamar un asesor?",
    );
  });

  it("does not greet twice when a person picks a stage during the first turn", async () => {
    const { threadId } = await receive("Hola, busco 2 dormitorios");
    const { companyId } = await thread();
    ctx.llm.push(async () => {
      await changeThreadStage(
        ctx,
        {
          companyId,
          operatorId: null,
          actorEmail: "vicky@altamira.uy",
          support: false,
        },
        threadId,
        "to_contact",
      );
      return { reply: "¡Hola! ¿Con qué presupuesto contás?" };
    });
    await processThread(ctx, threadId);
    expect(await thread()).toMatchObject({
      stage: "to_contact",
      state: "qualify",
    });
  });

  it("hands off on the company's own items: required ones gate, optional ones do not", async () => {
    await resetDb();
    pnid = (
      await createCompany(testDb(), {
        config: {
          collect: [
            {
              key: "zone",
              name: "Zona",
              description: "Barrio preferido.",
              required: false,
            },
            {
              key: "moveIn",
              name: "Mudanza",
              description: "Cuándo se quiere mudar.",
              required: true,
            },
          ],
        },
      })
    ).whatsappPhoneNumberId!;
    const { threadId } = await receive("Hola, me gusta Pocitos");
    ctx.llm.push({ reply: "¿Para cuándo?", collected: { zone: "Pocitos" } });
    await processThread(ctx, threadId);
    expect((await thread()).state).toBe("qualify");
    expect(ctx.llm.calls[0]?.turnContext).toContain("- Zona [zone]: (unknown)");
    expect(ctx.llm.calls[0]?.scenario.config.collect).toHaveLength(2);

    await receive("En marzo");
    ctx.llm.push({
      reply: "¿Cuándo te llamamos?",
      intent: "qualified",
      collected: { moveIn: "Marzo" },
    });
    await processThread(ctx, threadId);
    const saved = await thread();
    expect(saved).toMatchObject({ state: "handoff", stage: "to_contact" });
    expect(saved.collected).toEqual({ zone: "Pocitos", moveIn: "Marzo" });
  });

  it("keeps a lead in qualifying when required items are filled with intent=continue so a follow-up disqualification still closes (LUI-43)", async () => {
    const { threadId } = await receive(
      "Busco alquilar algo de 2 dormitorios, tengo 20 mil, no los conozco",
    );
    ctx.llm.push({
      reply: "¿Buscás compra o alquiler? ¿Los 20 mil son en pesos o dólares?",
      intent: "continue",
      collected: {
        interest: "2 dormitorios",
        budget: "20 mil",
        knowsProjects: "No",
      },
      summary: "- Aclarando si busca compra o alquiler.",
    });
    await processThread(ctx, threadId);
    await ctx.crm.drain();

    let saved = await thread();
    expect(saved).toMatchObject({
      stage: "qualifying",
      state: "qualify",
      handedOffAt: null,
    });

    await receive("Solo alquiler, en pesos");
    ctx.llm.push({
      reply: "Por el momento trabajamos solo venta.",
      intent: "disqualified",
      summary: "- Solo busca alquiler en pesos; fuera de oferta.",
    });
    await processThread(ctx, threadId);
    await ctx.crm.drain();

    expect(ctx.llm.calls.at(-1)?.turnContext).not.toContain("null");
    expect(ctx.llm.calls.at(-1)?.turnContext).toContain(
      "Every required item is already recorded",
    );
    saved = await thread();
    expect(saved).toMatchObject({
      stage: "disqualified",
      state: "closed",
      handedOffAt: null,
    });
    expect(
      ctx.integrations.fakes.crm.contacts.get("+59899111222")?.lead.summary,
    ).toContain("Estado: Descalificado\nEtapa: Descalificado");
  });

  it("keeps the handoff and flags the thread when WhatsApp refuses the reply", async () => {
    const failing = new FakeChannel();
    failing.sendText = async () => {
      throw new ChannelError("Re-engagement message", 131047);
    };
    ctx = createTestContext({ integrations: { channelFor: () => failing } });
    const { threadId } = await receive("Hola");
    await expect(processThread(ctx, threadId)).resolves.toBe("send_failed");
    const saved = await thread();
    expect(saved.needsHuman).toBe(true);
    expect(saved.needsHumanReason).toContain(
      "send_failed: Re-engagement message",
    );
    expect(saved.messages.at(-1)).toMatchObject({
      direction: "outbound",
      status: "failed",
      waMessageId: null,
    });
  });

  it("does not answer once WhatsApp's 24-hour window has closed", async () => {
    const { threadId } = await receive("Hola", {
      sentAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });
    await expect(processThread(ctx, threadId)).resolves.toBe("window_closed");
    expect(ctx.integrations.fakes.channel.sent).toHaveLength(0);
  });

  it("skips a thread another process is answering", async () => {
    const { threadId } = await receive("Hola");
    const outcome = await withThreadLease(ctx, threadId, () =>
      processThread(ctx, threadId),
    );
    expect(outcome).toEqual({ claimed: true, result: "busy" });
  });
});

describe("recovery", () => {
  it("schedules messages nobody answered, e.g. after a restart", async () => {
    const { threadId } = await receive("Hola");
    await testDb().message.updateMany({
      data: { createdAt: new Date(Date.now() - 60_000) },
    });
    const result = await sweepOnce(ctx);
    expect(result.scheduled).toBe(1);
    await settle(ctx);
    expect(
      (await testDb().thread.findUniqueOrThrow({ where: { id: threadId } }))
        .lastMessagePreview,
    ).toBe("Respuesta de prueba.");
  });

  it("retries a failed CRM write with backoff until it succeeds", async () => {
    let down = true;
    const flaky: Crm = {
      kind: "fake",
      async upsertLead() {
        if (down) throw new Error("HubSpot returned 503");
        return { contactId: "hs-1" };
      },
    };
    let now = new Date();
    ctx = createTestContext({
      integrations: { crmFor: () => flaky },
      now: () => now,
    });
    const { threadId } = await receive("No me interesa");
    await ctx.crm.drain();
    ctx.llm.push({ reply: "Gracias por avisar.", intent: "not_interested" });
    await processThread(ctx, threadId);
    await ctx.crm.drain();

    let saved = await testDb().thread.findUniqueOrThrow({
      where: { id: threadId },
    });
    expect(saved).toMatchObject({
      state: "closed",
      crmPendingAction: "close",
      crmAttempts: 1,
      crmLastError: "HubSpot returned 503",
    });
    expect(saved.crmNextAttemptAt!.getTime()).toBeGreaterThan(now.getTime());

    await sweepOnce(ctx);
    expect(
      (await testDb().thread.findUniqueOrThrow({ where: { id: threadId } }))
        .crmContactId,
    ).toBeNull();

    down = false;
    now = new Date(now.getTime() + 2 * 60_000);
    // A process that crashed mid-write left its lease behind; once expired it must not block the retry.
    await testDb().thread.update({
      where: { id: threadId },
      data: { crmLeaseUntil: new Date(now.getTime() - 1000) },
    });
    await sweepOnce(ctx);
    saved = await testDb().thread.findUniqueOrThrow({
      where: { id: threadId },
    });
    expect(saved).toMatchObject({
      crmPendingAction: null,
      crmContactId: "hs-1",
      crmLastError: null,
      crmLeaseUntil: null,
    });
  });
});

/** A CRM that records every write and can be held, to prove nobody waits for it. */
function recordingCrm() {
  const calls: CrmLead[] = [];
  let release: () => void = () => {};
  let held: Promise<void> | null = null;
  const crm: Crm & {
    calls: CrmLead[];
    hold(): void;
    release(): void;
    failWith: string | null;
  } = {
    kind: "fake",
    calls,
    failWith: null,
    hold() {
      held = new Promise((resolve) => (release = resolve));
    },
    release() {
      release();
      held = null;
    },
    async upsertLead(lead) {
      calls.push(lead);
      if (held) await held;
      if (crm.failWith) throw new Error(crm.failWith);
      return { contactId: lead.existingContactId ?? "hs-1" };
    },
  };
  return crm;
}

describe("HubSpot from the first message", () => {
  it("creates the contact on the lead's first message, with the WhatsApp name and phone, before the bot answers", async () => {
    const { threadId } = await receive("Hola");
    await ctx.crm.drain();

    const contact = ctx.integrations.fakes.crm.contacts.get("+59899111222");
    expect(contact?.lead).toMatchObject({
      phone: "+59899111222",
      name: "Ana",
      email: null,
      existingContactId: null,
    });
    expect(contact?.lead.summary).toContain(
      "Estado: En conversación con el asistente",
    );
    expect(contact?.lead.summary).toContain("Lead: Hola");
    const saved = await thread();
    expect(saved).toMatchObject({
      id: threadId,
      crmContactId: "fake-contact-1",
      crmPendingAction: null,
    });
    expect(saved.messages.filter((m) => m.direction === "outbound")).toEqual(
      [],
    );
  });

  it("finds the lead's existing contact by phone instead of creating a second one", async () => {
    await ctx.integrations.fakes.crm.upsertLead({
      phone: "+59899111222",
      name: "Ana",
      email: "ana@example.com",
      existingContactId: "hs-existing",
      summary: "",
    });
    const { threadId } = await receive("Hola");
    await ctx.crm.drain();
    await processThread(ctx, threadId);
    await ctx.crm.drain();

    expect(ctx.integrations.fakes.crm.contacts.size).toBe(1);
    expect((await thread()).crmContactId).toBe("hs-existing");
  });

  it("creates one contact when two first messages arrive at once, then writes to it by id", async () => {
    const crm = recordingCrm();
    ctx = createTestContext({ integrations: { crmFor: () => crm } });
    const [{ threadId }] = await Promise.all([
      receive("Hola"),
      receive("¿Están?"),
    ]);
    await ctx.crm.drain();
    expect(crm.calls).toHaveLength(1);
    expect(crm.calls[0]?.existingContactId).toBeNull();

    ctx.llm.push({ reply: "¿Qué buscás?", summary: "- Saludó." });
    await processThread(ctx, threadId);
    await ctx.crm.drain();
    expect(crm.calls.map((call) => call.existingContactId)).toEqual([
      null,
      "hs-1",
    ]);
  });

  it("updates the same contact after a turn that changed something, and only then", async () => {
    const crm = recordingCrm();
    ctx = createTestContext({ integrations: { crmFor: () => crm } });
    const { threadId } = await receive("Hola, busco 2 dormitorios");
    await ctx.crm.drain();
    expect(crm.calls).toHaveLength(1);

    ctx.llm.push({
      reply: "¿Con qué presupuesto contás?",
      collected: { interest: "2 dormitorios" },
      summary: "- Busca 2 dormitorios.",
    });
    await processThread(ctx, threadId);
    await ctx.crm.drain();
    expect(crm.calls).toHaveLength(2);
    expect(crm.calls[1]?.summary).toContain("Interés: 2 dormitorios");
    expect(crm.calls[1]?.summary).toContain("- Busca 2 dormitorios.");

    // Nothing new: same fields, summary kept, same stage.
    await receive("¿Tienen cochera?");
    ctx.llm.push({ reply: "Eso te lo confirma un asesor." });
    await processThread(ctx, threadId);
    await ctx.crm.drain();
    expect(crm.calls).toHaveLength(2);

    await receive("Hasta 150 mil");
    ctx.llm.push({
      reply: "¿Ya conocés los proyectos?",
      collected: { budget: "Hasta USD 150.000" },
      summary: "- Busca 2 dormitorios.\n- Hasta USD 150.000.",
    });
    await processThread(ctx, threadId);
    await ctx.crm.drain();
    expect(crm.calls).toHaveLength(3);
    expect(crm.calls[2]).toMatchObject({ existingContactId: "hs-1" });
    expect(crm.calls[2]?.summary).toContain("Presupuesto: Hasta USD 150.000");
  });

  it("never holds a reply for HubSpot, slow or failing", async () => {
    const crm = recordingCrm();
    crm.hold();
    ctx = createTestContext({ integrations: { crmFor: () => crm } });
    const { threadId } = await receive("Hola");
    ctx.llm.push({ reply: "¡Hola! ¿Qué buscás?", summary: "- Saludó." });
    await expect(processThread(ctx, threadId)).resolves.toBe("replied");
    await receive("Un 2 dormitorios");
    ctx.llm.push({
      reply: "¿Con qué presupuesto?",
      collected: { interest: "2 dormitorios" },
    });
    await expect(processThread(ctx, threadId)).resolves.toBe("replied");
    expect(ctx.integrations.fakes.channel.sent).toHaveLength(2);
    expect((await thread()).crmSyncedAt).toBeNull();

    crm.failWith = "HubSpot returned 503";
    crm.release();
    await ctx.crm.drain();
    const saved = await thread();
    expect(saved.crmPendingAction).not.toBeNull();
    expect(saved).toMatchObject({
      crmAttempts: 1,
      crmLastError: "HubSpot returned 503",
    });
    expect(saved.crmNextAttemptAt).not.toBeNull();

    await receive("Hasta 150 mil");
    ctx.llm.push({
      reply: "¿Ya conocés los proyectos?",
      collected: { budget: "USD 150.000" },
    });
    await expect(processThread(ctx, threadId)).resolves.toBe("replied");
    expect(ctx.integrations.fakes.channel.sent).toHaveLength(3);
  });
});

describe("a lead who wants to talk to a person now", () => {
  it("goes straight to Por contactar with items missing, call time Lo antes posible, and HubSpot gets it", async () => {
    const askedAt = new Date(Date.now() - 60_000);
    const { threadId } = await receive("Hola, llámenme ya por favor", {
      sentAt: askedAt,
    });
    ctx.llm.push({
      reply:
        "¡Claro! Un asesor te va a contactar lo antes posible. Si preferís, llamá ya al 2600 1234.",
      callNow: true,
      summary: "- Pidió hablar con una persona ya.",
    });
    await processThread(ctx, threadId);
    await ctx.crm.drain();

    const saved = await thread();
    expect(saved).toMatchObject({
      stage: "to_contact",
      callTime: "Lo antes posible",
      collected: {},
      needsHuman: false,
      crmPendingAction: null,
    });
    expect(saved.handedOffAt).toEqual(askedAt);
    expect(saved.messages.at(-1)?.body).toBe(
      "¡Claro! Un asesor te va a contactar lo antes posible. Si preferís, llamá ya al 2600 1234.",
    );
    const summary =
      ctx.integrations.fakes.crm.contacts.get("+59899111222")?.lead.summary ??
      "";
    expect(summary).toContain("Estado: Derivado a asesor");
    expect(summary).toContain("Contacto preferido: Lo antes posible");

    await receive("¿Y dónde queda?");
    await processThread(ctx, threadId);
    const context = ctx.llm.calls.at(-1)?.turnContext ?? "";
    expect(context).toContain("asked to talk to a person right away");
    expect(context).toContain("Do not ask for anything");
    expect((await thread()).stage).toBe("to_contact");
  });

  it("reaches the advisor with the company's number when the instructions give one (local fake model)", async () => {
    await resetDb();
    pnid = (
      await createCompany(testDb(), {
        instructions:
          "Si alguien quiere llamar ya, el número directo de ventas es +598 2600 1234.",
      })
    ).whatsappPhoneNumberId!;
    const fake = createIntegrations(testEnv()).fakes.llm;
    ctx = createTestContext({ integrations: { llmFor: () => fake } });
    const { threadId } = await receive("Quiero hablar con alguien, llámenme");
    await processThread(ctx, threadId);
    const saved = await thread();
    expect(saved).toMatchObject({
      stage: "to_contact",
      callTime: "Lo antes posible",
    });
    expect(saved.messages.at(-1)?.body).toContain("+598 2600 1234");
  });
});

describe("after a person changes the stage", () => {
  const vicky = async () => ({
    companyId: (await thread()).companyId,
    operatorId: null,
    actorEmail: "vicky@altamira.uy",
    support: false,
  });

  async function handOff() {
    const { threadId } = await receive(
      "Busco 2 dormitorios, tengo 150 mil y no conozco los proyectos",
      { sentAt: new Date(Date.now() - 30 * 60_000) },
    );
    ctx.llm.push({
      reply: "¿Cuándo te puede llamar un asesor?",
      intent: "qualified",
      collected: {
        interest: "2 dormitorios",
        budget: "USD 150.000",
        knowsProjects: "No",
      },
    });
    await processThread(ctx, threadId);
    return threadId;
  }

  it("back to Calificando: asks what is missing, and returns the lead to the end of the queue once it is all in", async () => {
    const { threadId } = await receive("Hola, busco 2 dormitorios");
    ctx.llm.push({
      reply: "¿Con qué presupuesto contás?",
      callNow: true,
      collected: { interest: "2 dormitorios" },
    });
    await processThread(ctx, threadId);
    expect((await thread()).stage).toBe("to_contact");

    await changeThreadStage(ctx, await vicky(), threadId, "qualifying");
    await receive("Igual primero quiero saber precios");
    ctx.llm.push({ reply: "Desde USD 120.000. ¿Con qué presupuesto contás?" });
    await processThread(ctx, threadId);
    expect(ctx.llm.calls.at(-1)?.turnContext).toContain(
      "ask naturally about one thing still missing: Presupuesto [budget], Conoce los proyectos [knowsProjects] (required)",
    );
    let saved = await thread();
    expect(saved).toMatchObject({ stage: "qualifying", state: "qualify" });

    const lastAt = new Date();
    await receive("150 mil, y no conozco los proyectos", { sentAt: lastAt });
    ctx.llm.push({
      reply: "Perfecto, un asesor te va a llamar.",
      intent: "qualified",
      collected: { budget: "USD 150.000", knowsProjects: "No" },
    });
    await processThread(ctx, threadId);
    saved = await thread();
    expect(saved).toMatchObject({
      stage: "to_contact",
      stageChangedByEmail: null,
    });
    expect(saved.handedOffAt).toEqual(lastAt);
  });

  it("Sin interés: keeps answering without qualifying, until the lead asks for a person", async () => {
    const threadId = await handOff();
    await changeThreadStage(ctx, await vicky(), threadId, "not_interested");
    await ctx.crm.drain();
    expect(
      ctx.integrations.fakes.crm.contacts.get("+59899111222")?.lead.summary,
    ).toContain("Etapa: Sin interés (la eligió vicky@altamira.uy el ");

    await receive("¿La entrega es en 2027?");
    ctx.llm.push({ reply: "Sí, en diciembre de 2027." });
    await processThread(ctx, threadId);
    expect(ctx.llm.calls.at(-1)?.turnContext).toContain(
      "marked this lead as not interested",
    );
    expect((await thread()).stage).toBe("not_interested");

    await receive("Bueno, llámenme");
    ctx.llm.push({ reply: "Un asesor te va a contactar.", callNow: true });
    await processThread(ctx, threadId);
    expect(await thread()).toMatchObject({
      stage: "to_contact",
      callTime: "Lo antes posible",
      stageChangedByEmail: null,
    });
  });

  it("Contactado and back to Por contactar: the bot only asks for a call time, never moves the stage", async () => {
    const threadId = await handOff();
    await changeThreadStage(ctx, await vicky(), threadId, "contacted");
    await changeThreadStage(ctx, await vicky(), threadId, "to_contact");
    await receive("¿Tienen cochera?");
    ctx.llm.push({ reply: "Sí. ¿Cuándo te puede llamar un asesor?" });
    await processThread(ctx, threadId);
    expect(ctx.llm.calls.at(-1)?.turnContext).toContain(
      "ask when or how an advisor can contact them",
    );
    expect(await thread()).toMatchObject({
      stage: "to_contact",
      contactedAt: null,
      stageChangedByEmail: "vicky@altamira.uy",
    });
  });

  it("all-optional company: moves to Por contactar when a lead prefers WhatsApp messages instead of a call", async () => {
    await resetDb();
    pnid = (
      await createCompany(testDb(), {
        config: {
          ...baseConfig,
          collect: baseConfig.collect.map((item) => ({
            ...item,
            required: false,
          })),
        },
      })
    ).whatsappPhoneNumberId!;
    ctx = createTestContext({ now: () => new Date("2026-11-24T17:00:00Z") });

    const { threadId } = await receive(
      "Hola, busco 2 dormitorios en Tres Cruces",
      { sentAt: new Date("2026-11-24T16:55:00Z") },
    );
    ctx.llm.push({
      reply: "¡Hola! Tenemos unidades de 2 dormitorios en Tres Cruces.",
      collected: { interest: "2 dormitorios, Tres Cruces" },
      intent: "continue",
    });
    await processThread(ctx, threadId);
    expect(await thread()).toMatchObject({
      stage: "qualifying",
      state: "qualify",
      handedOffAt: null,
    });

    const preferredAt = new Date("2026-11-24T16:58:01Z");
    await receive("Gracias. Prefiero por mensaje", { sentAt: preferredAt });
    ctx.llm.push({
      reply:
        "Entendido. Un asesor te va a contactar por WhatsApp a la brevedad.",
      callTime: "Por mensaje / WhatsApp",
      intent: "qualified",
      summary:
        "- Interés en 2 dormitorios en Tres Cruces.\n- Prefiere contacto por WhatsApp.",
    });
    await processThread(ctx, threadId);
    await ctx.crm.drain();

    const saved = await thread();
    expect(saved).toMatchObject({
      stage: "to_contact",
      callTime: "Por mensaje / WhatsApp",
    });
    expect(saved.handedOffAt).toEqual(preferredAt);
    const summary =
      ctx.integrations.fakes.crm.contacts.get("+59899111222")?.lead.summary ??
      "";
    expect(summary).toContain("Estado: Derivado a asesor");
    expect(summary).toContain("Etapa: Por contactar");
    expect(summary).toContain("Contacto preferido: Por mensaje / WhatsApp");
  });
});

describe("multi-bubble replies", () => {
  it("sends each bubble sequentially with a pause between bubbles and stores them in order", async () => {
    const delays: number[] = [];
    const fixedNow = new Date("2026-11-25T18:00:00Z");
    ctx = createTestContext({
      now: () => fixedNow,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    const { threadId } = await receive("Hola, qué proyectos tienen?", {
      sentAt: new Date("2026-11-25T17:59:50Z"),
    });
    ctx.llm.push({
      replies: [
        "Hola Ana, soy Sofía.",
        "Tenemos Altamira Tres Cruces y Altamira Libertad.",
        "¿Cuál zona te interesa más?",
      ],
    });

    await expect(processThread(ctx, threadId)).resolves.toBe("replied");

    expect(delays).toHaveLength(2);
    expect(delays.every((ms) => ms >= 500 && ms <= 1_400)).toBe(true);
    expect(ctx.integrations.fakes.channel.sent).toMatchObject([
      { kind: "text", body: "Hola Ana, soy Sofía." },
      {
        kind: "text",
        body: "Tenemos Altamira Tres Cruces y Altamira Libertad.",
      },
      { kind: "text", body: "¿Cuál zona te interesa más?" },
    ]);

    const saved = await thread();
    const outbound = saved.messages.filter((m) => m.direction === "outbound");
    expect(outbound.map((m) => m.body)).toEqual([
      "Hola Ana, soy Sofía.",
      "Tenemos Altamira Tres Cruces y Altamira Libertad.",
      "¿Cuál zona te interesa más?",
    ]);
    // Strictly increasing timestamps even under a frozen clock.
    expect(outbound[0]!.sentAt.getTime()).toBeLessThan(
      outbound[1]!.sentAt.getTime(),
    );
    expect(outbound[1]!.sentAt.getTime()).toBeLessThan(
      outbound[2]!.sentAt.getTime(),
    );
    expect(saved.lastMessagePreview).toBe("¿Cuál zona te interesa más?");
  });

  it("stops sending remaining bubbles and flags needsHuman if a middle bubble fails", async () => {
    let calls = 0;
    const flaky = new FakeChannel();
    const origSendText = flaky.sendText.bind(flaky);
    flaky.sendText = async (input) => {
      calls += 1;
      if (calls === 2) throw new ChannelError("rate limited", 429, 429);
      return origSendText(input);
    };
    ctx = createTestContext({
      integrations: { channelFor: () => flaky },
    });

    const { threadId } = await receive("Hola");
    ctx.llm.push({
      replies: ["Primera burbuja.", "Segunda que falla.", "Tercera omitida."],
    });

    await expect(processThread(ctx, threadId)).resolves.toBe("send_failed");
    expect(flaky.sent).toHaveLength(1);
    const saved = await thread();
    const outbound = saved.messages.filter((m) => m.direction === "outbound");
    expect(outbound).toMatchObject([
      { body: "Primera burbuja.", status: "sent" },
      { body: "Segunda que falla.", status: "failed" },
    ]);
    expect(saved.needsHuman).toBe(true);
    expect(saved.needsHumanReason).toContain("send_failed");
  });

  it("stops sending remaining bubbles if an operator pauses the thread mid-burst", async () => {
    let threadIdRef = "";
    ctx = createTestContext({
      sleep: async () => {
        await testDb().thread.update({
          where: { id: threadIdRef },
          data: { paused: true, pausedAt: new Date() },
        });
      },
    });
    const { threadId } = await receive("Hola");
    threadIdRef = threadId;
    ctx.llm.push({
      replies: ["Primera burbuja.", "Segunda cancelada por pausa."],
    });

    await expect(processThread(ctx, threadId)).resolves.toBe("replied");
    expect(ctx.integrations.fakes.channel.sent).toMatchObject([
      { kind: "text", body: "Primera burbuja." },
    ]);
    const saved = await thread();
    expect(
      saved.messages
        .filter((m) => m.direction === "outbound")
        .map((m) => m.body),
    ).toEqual(["Primera burbuja."]);
  });

  it("does not clobber a newer advisor message preview when takeover happens mid-burst", async () => {
    let threadIdRef = "";
    const t0 = new Date("2026-11-25T18:00:00Z");
    const t1 = new Date("2026-11-25T18:00:05Z");
    ctx = createTestContext({
      now: () => t0,
      sleep: async () => {
        await testDb().thread.update({
          where: { id: threadIdRef },
          data: {
            paused: true,
            pausedAt: t1,
            lastMessageAt: t1,
            lastMessagePreview: "Hola, te escribe Vicky",
          },
        });
      },
    });
    const { threadId } = await receive("Hola", {
      sentAt: new Date("2026-11-25T17:59:50Z"),
    });
    threadIdRef = threadId;
    ctx.llm.push({
      replies: ["Primera burbuja.", "Segunda cancelada."],
    });

    await expect(processThread(ctx, threadId)).resolves.toBe("replied");
    const saved = await thread();
    expect(saved.lastMessageAt).toEqual(t1);
    expect(saved.lastMessagePreview).toBe("Hola, te escribe Vicky");
  });

  it("stops remaining bubbles and skips sendFileIds if company assistantPaused flips mid-burst", async () => {
    const company = await testDb().company.findFirstOrThrow();
    const pub = await testDb().knowledgeFile.create({
      data: {
        companyId: company.id,
        name: "Brochure.pdf",
        nameKey: "brochure.pdf",
        format: "pdf",
        mimeType: "application/pdf",
        sizeBytes: 100,
        sha256: "pub",
        text: "Brochure",
        charCount: 8,
        visibility: "public",
        storagePath: `${company.id}/brochure.pdf`,
      },
    });
    await ctx.storage.upload(
      pub.storagePath!,
      Buffer.from("%PDF-1.4"),
      "application/pdf",
    );
    ctx = createTestContext({
      sleep: async () => {
        await testDb().company.update({
          where: { id: company.id },
          data: { assistantPaused: true },
        });
      },
    });
    const { threadId } = await receive("Pasame el brochure");
    ctx.llm.push({
      replies: ["Te envío el brochure.", "Avisame qué te parece."],
      sendFileIds: [pub.id],
    });

    await expect(processThread(ctx, threadId)).resolves.toBe("replied");
    expect(ctx.integrations.fakes.channel.sent).toMatchObject([
      { kind: "text", body: "Te envío el brochure." },
    ]);
  });

  it("stops the stale bubbles and files when the lead writes mid-burst, and answers the new message next", async () => {
    const company = await testDb().company.findFirstOrThrow();
    const pub = await testDb().knowledgeFile.create({
      data: {
        companyId: company.id,
        name: "Brochure.pdf",
        nameKey: "brochure.pdf",
        format: "pdf",
        mimeType: "application/pdf",
        sizeBytes: 100,
        sha256: "pub",
        text: "Brochure",
        charCount: 8,
        visibility: "public",
        storagePath: `${company.id}/brochure.pdf`,
      },
    });
    let now = new Date("2026-11-27T18:26:54.788Z");
    ctx = createTestContext({
      now: () => now,
      sleep: async () => {
        await receive("Busco 2 dormitorios", {
          sentAt: new Date("2026-11-27T18:26:55.000Z"),
        });
        now = new Date("2026-11-27T18:26:57.485Z");
      },
    });
    await ctx.storage.upload(
      pub.storagePath!,
      Buffer.from("%PDF-1.4"),
      "application/pdf",
    );

    const { threadId } = await receive("Hola, qué proyectos tienen?", {
      sentAt: new Date("2026-11-27T18:26:47.000Z"),
    });
    ctx.llm.push({
      replies: [
        "Hola Ana, soy Sofía.",
        "Tenemos Altamira Tres Cruces y Altamira Libertad.",
      ],
      sendFileIds: [pub.id],
    });
    await expect(processThread(ctx, threadId)).resolves.toBe("replied");

    expect(ctx.integrations.fakes.channel.sent).toMatchObject([
      { kind: "text", body: "Hola Ana, soy Sofía." },
    ]);
    const afterFirst = await thread();
    expect(
      afterFirst.messages.map((m) => [
        m.direction,
        m.body,
        m.handledAt !== null,
      ]),
    ).toEqual([
      ["inbound", "Hola, qué proyectos tienen?", true],
      ["outbound", "Hola Ana, soy Sofía.", false],
      ["inbound", "Busco 2 dormitorios", false],
    ]);

    now = new Date("2026-11-27T18:27:00.000Z");
    ctx.llm.push({ reply: "Genial, ¿con qué presupuesto contás?" });
    await expect(processThread(ctx, threadId)).resolves.toBe("replied");

    expect(ctx.llm.calls[1]?.messages).toEqual([
      { role: "user", content: "Hola, qué proyectos tienen?" },
      { role: "assistant", content: "Hola Ana, soy Sofía." },
      { role: "user", content: "Busco 2 dormitorios" },
    ]);
  });

  it("keeps a pending inbound message last when its Meta timestamp precedes the prior outbound sentAt", async () => {
    let now = new Date("2026-11-27T18:26:57.485Z");
    ctx = createTestContext({ now: () => now });

    const { threadId } = await receive("Hola", {
      sentAt: new Date("2026-11-27T18:26:47.000Z"),
    });
    ctx.llm.push({ reply: "¡Hola! ¿Con qué presupuesto contás?" });
    await expect(processThread(ctx, threadId)).resolves.toBe("replied");

    // Meta webhook timestamps have whole-second precision (18:26:57.000 < 18:26:57.485).
    await receive("150 mil", {
      sentAt: new Date("2026-11-27T18:26:57.000Z"),
    });
    now = new Date("2026-11-27T18:27:00.000Z");
    ctx.llm.push({ reply: "Perfecto, ¿conocés nuestros proyectos?" });
    await expect(processThread(ctx, threadId)).resolves.toBe("replied");

    expect(ctx.llm.calls[1]?.messages).toEqual([
      { role: "user", content: "Hola" },
      { role: "assistant", content: "¡Hola! ¿Con qué presupuesto contás?" },
      { role: "user", content: "150 mil" },
    ]);
  });
});
