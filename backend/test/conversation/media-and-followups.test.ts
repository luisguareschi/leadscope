import { randomBytes } from "node:crypto";
import sharp from "sharp";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const reportErrorMock = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/monitoring.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/monitoring.js")>()),
  reportError: reportErrorMock,
}));

import { createApp } from "../../src/app.js";
import {
  messagePreview,
  recordInboundMessage,
} from "../../src/conversation/inbound.js";
import {
  POST_MEDIA_DELAY_MS,
  processThread,
} from "../../src/conversation/process-thread.js";
import { sweepOnce } from "../../src/conversation/sweeper.js";
import { MAX_WHATSAPP_IMAGE_BYTES } from "../../src/features/knowledge/prepare-upload.js";
import { MissingIntegrationError } from "../../src/integrations/registry.js";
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
  settle,
  testDb,
  type TestContext,
} from "../support/harness.js";
import { makePdf } from "../support/file-fixtures.js";

const db = testDb();
let now: Date;
let ctx: TestContext;
let app: ReturnType<typeof createApp>;
let companyId: string;
let phoneNumberId: string;
const asAna = { Authorization: "Bearer dev:ana@altamira.uy" };

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

beforeEach(async () => {
  await resetDb();
  reportErrorMock.mockClear();
  now = new Date("2026-11-25T15:00:00Z");
  const company = await createCompany(db, {
    slug: "altamira",
    name: "Altamira",
    config: {
      ...baseConfig,
      followUp: { enabled: true, delayHours: 4, maxCount: 1 },
      inactivity: { noResponseHours: 24 },
    },
  });
  companyId = company.id;
  phoneNumberId = company.whatsappPhoneNumberId!;
  await db.operator.create({ data: { email: "ana@altamira.uy", companyId } });
  ctx = createTestContext({ now: () => now });
  app = createApp(ctx);
});

describe("inbound audio transcription & image vision (LUI-19)", () => {
  it("answers a transcribed voice note using the LLM, and sends nonText when there is no transcript", async () => {
    ctx.llm.push({ reply: "Claro, tenemos opciones de 2 dormitorios." });
    const withTranscript = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.aud-ok",
        type: "audio",
        body: "Hola, busco un 2 dormitorios",
        sentAt: now,
      }),
    );
    if (withTranscript.status !== "recorded")
      throw new Error(withTranscript.status);
    await processThread(ctx, withTranscript.threadId);
    expect(ctx.llm.calls).toHaveLength(1);
    expect(ctx.llm.calls[0]!.messages[0]!.content).toContain(
      'Transcript: "Hola, busco un 2 dormitorios"',
    );
    expect(ctx.integrations.fakes.channel.sent[0]).toMatchObject({
      kind: "text",
      body: "Claro, tenemos opciones de 2 dormitorios.",
    });

    // Without transcript: falls back to nonText fixed message without calling LLM.
    const noTranscript = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.aud-empty",
        from: "59899111333",
        type: "audio",
        body: "",
        sentAt: now,
      }),
    );
    if (noTranscript.status !== "recorded")
      throw new Error(noTranscript.status);
    await processThread(ctx, noTranscript.threadId);
    expect(ctx.llm.calls).toHaveLength(1);
    expect(ctx.integrations.fakes.channel.sent[1]).toMatchObject({
      kind: "text",
      body: "¿Me lo escribís?",
    });
  });

  it("downloads an inbound image into storage and passes it to Claude Vision", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(PNG_BYTES, {
        status: 200,
        headers: { "content-type": "image/png" },
      }),
    );
    try {
      ctx.llm.push({ reply: "Veo el plano que me pasaste." });
      const recorded = await recordInboundMessage(
        ctx,
        inbound(phoneNumberId, {
          waMessageId: "wamid.img-1",
          type: "image",
          body: "¿Tienen algo así?",
          mediaUrl: "https://cdn.kapso.ai/plano.png",
          mediaMimeType: "image/png",
          mediaFileName: "plano.png",
          sentAt: now,
        }),
      );
      if (recorded.status !== "recorded") throw new Error(recorded.status);
      await processThread(ctx, recorded.threadId);
      expect(ctx.llm.calls).toHaveLength(1);
      expect(ctx.llm.calls[0]!.messages[0]!.images).toEqual([
        { mediaType: "image/png", base64: PNG_BYTES.toString("base64") },
      ]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("downloads an inbound image across a Kapso 302 redirect to R2 and passes it to Claude Vision", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: {
            location:
              "https://kapso-ai-prod.acct.r2.cloudflarestorage.com/img-1.png",
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(PNG_BYTES, {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
      );
    try {
      ctx.llm.push({ reply: "Recibí la foto." });
      const recorded = await recordInboundMessage(
        ctx,
        inbound(phoneNumberId, {
          waMessageId: "wamid.img-redirect",
          type: "image",
          body: "",
          mediaUrl:
            "https://app.kapso.ai/rails/active_storage/blobs/redirect/signed/foto.png",
          mediaMimeType: "image/png",
          mediaFileName: "foto.png",
          sentAt: now,
        }),
      );
      if (recorded.status !== "recorded") throw new Error(recorded.status);
      const stored = await db.message.findUniqueOrThrow({
        where: { waMessageId: "wamid.img-redirect" },
      });
      expect(stored.mediaPath).toBeTruthy();

      await processThread(ctx, recorded.threadId);
      expect(ctx.llm.calls).toHaveLength(1);
      expect(ctx.llm.calls[0]!.messages[0]!.images).toEqual([
        { mediaType: "image/png", base64: PNG_BYTES.toString("base64") },
      ]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("asks the lead to resend an unavailable (131060) message instead of sending nonText", async () => {
    const recorded = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.unavail-1",
        from: "59899111777",
        type: "unavailable",
        body: "",
        sentAt: now,
      }),
    );
    if (recorded.status !== "recorded") throw new Error(recorded.status);
    await processThread(ctx, recorded.threadId);

    expect(ctx.llm.calls).toHaveLength(0);
    expect(ctx.integrations.fakes.channel.sent[0]).toMatchObject({
      kind: "text",
      body: "No pude recibir bien tu mensaje anterior. ¿Me lo puedes volver a enviar?",
    });

    ctx.llm.push({ reply: "¡Hola! Con gusto te ayudo." });
    await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.unavail-2",
        from: "59899111777",
        type: "text",
        body: "Hola, quiero información",
        sentAt: new Date(now.getTime() + 10_000),
      }),
    );
    await processThread(ctx, recorded.threadId);
    expect(ctx.llm.calls).toHaveLength(1);
    expect(ctx.llm.calls[0]!.messages[0]!.content).toContain("unavailable");
  });
});

describe("media sending from bot and panel (LUI-21)", () => {
  it("sends only public knowledge files chosen by the bot and never internal ones", async () => {
    const pubPath = `${companyId}/brochure.pdf`;
    const privPath = `${companyId}/costos-internos.pdf`;
    await ctx.storage.upload(pubPath, makePdf("Brochure"), "application/pdf");
    await ctx.storage.upload(privPath, makePdf("Costos"), "application/pdf");
    const pub = await db.knowledgeFile.create({
      data: {
        companyId,
        name: "Brochure.pdf",
        nameKey: "brochure.pdf",
        format: "pdf",
        mimeType: "application/pdf",
        sizeBytes: 100,
        sha256: "p1",
        text: "Brochure",
        charCount: 8,
        visibility: "public",
        storagePath: pubPath,
      },
    });
    const priv = await db.knowledgeFile.create({
      data: {
        companyId,
        name: "Costos.pdf",
        nameKey: "costos.pdf",
        format: "pdf",
        mimeType: "application/pdf",
        sizeBytes: 100,
        sha256: "p2",
        text: "Costos",
        charCount: 6,
        visibility: "internal",
        storagePath: privPath,
      },
    });

    ctx.llm.push({
      reply: "Te paso el brochure.",
      sendFileIds: [pub.id, priv.id],
    });
    const recorded = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, { body: "Pasame el brochure", sentAt: now }),
    );
    if (recorded.status !== "recorded") throw new Error(recorded.status);
    await processThread(ctx, recorded.threadId);

    const mediaSends = ctx.integrations.fakes.channel.sent.filter(
      (s) => s.kind === "image" || s.kind === "document",
    );
    expect(mediaSends).toHaveLength(1);
    expect(mediaSends[0]).toMatchObject({
      kind: "document",
      fileName: "Brochure.pdf",
      mimeType: "application/pdf",
    });
  });

  it("lets an operator send a direct upload or a public knowledge file, and blocks internal files", async () => {
    const pubPath = `${companyId}/plano.png`;
    await ctx.storage.upload(pubPath, PNG_BYTES, "image/png");
    const pub = await db.knowledgeFile.create({
      data: {
        companyId,
        name: "Plano.png",
        nameKey: "plano.png",
        format: "png",
        mimeType: "image/png",
        sizeBytes: PNG_BYTES.length,
        sha256: "img1",
        text: "",
        charCount: 0,
        visibility: "public",
        storagePath: pubPath,
      },
    });
    const priv = await db.knowledgeFile.create({
      data: {
        companyId,
        name: "Interno.pdf",
        nameKey: "interno.pdf",
        format: "pdf",
        mimeType: "application/pdf",
        sizeBytes: 100,
        sha256: "priv1",
        text: "Secreto",
        charCount: 7,
        visibility: "internal",
        storagePath: `${companyId}/interno.pdf`,
      },
    });

    const thread = await db.thread.create({
      data: {
        companyId,
        phone: "+59899111222",
        waId: "59899111222",
        lastInboundAt: now,
        lastMessageAt: now,
      },
    });

    // Reject internal knowledge file.
    const rejected = await request(app)
      .post(`/internal/threads/${thread.id}/messages`)
      .set(asAna)
      .send({ knowledgeFileId: priv.id })
      .expect(400);
    expect(rejected.body.error.code).toBe("file_not_public");

    // Allow public knowledge file.
    const sentPub = await request(app)
      .post(`/internal/threads/${thread.id}/messages`)
      .set(asAna)
      .send({ knowledgeFileId: pub.id, body: "Aquí va el plano" })
      .expect(201);
    expect(sentPub.body.message).toMatchObject({
      type: "image",
      body: "Aquí va el plano",
      media: { fileName: "Plano.png", mimeType: "image/png" },
    });

    // Direct multipart upload & download.
    const pdfBytes = makePdf("Oferta");
    const sentUpload = await request(app)
      .post(`/internal/threads/${thread.id}/messages`)
      .set(asAna)
      .field("body", "Adjunto cotización")
      .attach("file", pdfBytes, "cotizacion.pdf")
      .expect(201);
    expect(sentUpload.body.message).toMatchObject({
      type: "document",
      media: { fileName: "cotizacion.pdf", mimeType: "application/pdf" },
    });

    const downloaded = await request(app)
      .get(
        `/internal/threads/${thread.id}/messages/${sentUpload.body.message.id}/media`,
      )
      .set(asAna)
      .expect(200);
    expect(Buffer.compare(downloaded.body, pdfBytes)).toBe(0);
  });
});

describe("public files before the closing question", () => {
  async function publicPdf(options: { uploaded?: boolean } = {}) {
    const storagePath = `${companyId}/brochure.pdf`;
    if (options.uploaded !== false)
      await ctx.storage.upload(
        storagePath,
        makePdf("Brochure"),
        "application/pdf",
      );
    return db.knowledgeFile.create({
      data: {
        companyId,
        name: "Brochure.pdf",
        nameKey: "brochure.pdf",
        format: "pdf",
        mimeType: "application/pdf",
        sizeBytes: 100,
        sha256: "brochure",
        text: "Brochure",
        charCount: 8,
        visibility: "public",
        storagePath,
      },
    });
  }

  async function leadWrites(body: string): Promise<string> {
    const recorded = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, { body, sentAt: now }),
    );
    if (recorded.status !== "recorded") throw new Error(recorded.status);
    return recorded.threadId;
  }

  function outbound(threadId: string) {
    return db.message.findMany({
      where: { threadId, direction: "outbound" },
      orderBy: [{ sentAt: "asc" }, { createdAt: "asc" }],
    });
  }

  const sends = (channel: FakeChannel) =>
    channel.sent.map((sent) =>
      sent.kind === "text" ? sent.body : `[${sent.kind}] ${sent.fileName}`,
    );

  it("sends the file after the answer and before the closing question, and stores that order", async () => {
    const delays: number[] = [];
    ctx = createTestContext({
      now: () => now,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    const pdf = await publicPdf();
    const threadId = await leadWrites("Hola, ¿tienen brochure?");
    ctx.llm.push({
      replies: [
        "¡Hola! Soy Sofía.",
        "Aquí tienes el brochure de Tres Cruces.",
        "¿Es para vivir o para invertir?",
      ],
      sendFileIds: [pdf.id],
    });

    await expect(processThread(ctx, threadId)).resolves.toBe("replied");

    expect(sends(ctx.integrations.fakes.channel)).toEqual([
      "¡Hola! Soy Sofía.",
      "Aquí tienes el brochure de Tres Cruces.",
      "[document] Brochure.pdf",
      "¿Es para vivir o para invertir?",
    ]);
    // The pause after the file lets WhatsApp show it before the question lands.
    expect(delays).toHaveLength(3);
    expect(delays[2]).toBeGreaterThanOrEqual(POST_MEDIA_DELAY_MS);

    const stored = await outbound(threadId);
    expect(stored.map((m) => [m.type, m.body, m.mediaFileName])).toEqual([
      ["text", "¡Hola! Soy Sofía.", null],
      ["text", "Aquí tienes el brochure de Tres Cruces.", null],
      ["document", "", "Brochure.pdf"],
      ["text", "¿Es para vivir o para invertir?", null],
    ]);
    // Strictly ascending even under the frozen clock.
    const times = stored.map((m) => m.sentAt.getTime());
    expect(times.every((t, i) => i === 0 || t > times[i - 1]!)).toBe(true);
    const thread = await db.thread.findUniqueOrThrow({
      where: { id: threadId },
    });
    expect(thread.lastMessagePreview).toBe("¿Es para vivir o para invertir?");
  });

  it("sends the file last when the turn does not end on a question", async () => {
    const pdf = await publicPdf();
    const threadId = await leadWrites("Pásame el brochure");
    ctx.llm.push({
      replies: ["¡Hola! Soy Sofía.", "Aquí tienes el brochure."],
      sendFileIds: [pdf.id],
    });

    await expect(processThread(ctx, threadId)).resolves.toBe("replied");

    expect(sends(ctx.integrations.fakes.channel)).toEqual([
      "¡Hola! Soy Sofía.",
      "Aquí tienes el brochure.",
      "[document] Brochure.pdf",
    ]);
    const thread = await db.thread.findUniqueOrThrow({
      where: { id: threadId },
    });
    expect(thread.lastMessagePreview).toBe(
      messagePreview("document", "Brochure.pdf"),
    );
  });

  it.each([
    { interrupt: "a pause", at: "after the file", sleep: 2 },
    { interrupt: "a pause", at: "before the file", sleep: 1 },
    { interrupt: "a newer lead message", at: "after the file", sleep: 2 },
    { interrupt: "a newer lead message", at: "before the file", sleep: 1 },
  ])(
    "stops the rest of the turn on $interrupt $at",
    async ({ interrupt, sleep }) => {
      let threadIdRef = "";
      let sleeps = 0;
      ctx = createTestContext({
        now: () => now,
        sleep: async () => {
          sleeps += 1;
          if (sleeps !== sleep) return;
          if (interrupt === "a pause") {
            await db.thread.update({
              where: { id: threadIdRef },
              data: { paused: true, pausedAt: now },
            });
          } else {
            await leadWrites("Perdón, una cosa más");
          }
        },
      });
      const pdf = await publicPdf();
      threadIdRef = await leadWrites("Pásame el brochure");
      ctx.llm.push({
        replies: [
          "Aquí tienes el brochure.",
          "¿Es para vivir o para invertir?",
        ],
        sendFileIds: [pdf.id],
      });

      await expect(processThread(ctx, threadIdRef)).resolves.toBe("replied");

      expect(sends(ctx.integrations.fakes.channel)).toEqual(
        sleep === 2
          ? ["Aquí tienes el brochure.", "[document] Brochure.pdf"]
          : ["Aquí tienes el brochure."],
      );
      expect(
        (await outbound(threadIdRef)).map((m) => m.mediaFileName ?? m.body),
      ).toEqual(
        sleep === 2
          ? ["Aquí tienes el brochure.", "Brochure.pdf"]
          : ["Aquí tienes el brochure."],
      );
    },
  );

  it.each([
    { failure: "cannot be downloaded", failsTo: "download" },
    { failure: "is refused by WhatsApp", failsTo: "send" },
  ])(
    "records a file that $failure as failed and still asks the closing question",
    async ({ failsTo }) => {
      const channel = new FakeChannel();
      channel.sendMedia = async () => {
        throw new ChannelError("media rejected", 400, 400);
      };
      if (failsTo === "send")
        ctx = createTestContext({
          now: () => now,
          integrations: { channelFor: () => channel },
        });
      const usedChannel =
        failsTo === "send" ? channel : ctx.integrations.fakes.channel;
      const pdf = await publicPdf({ uploaded: failsTo === "send" });
      const threadId = await leadWrites("Pásame el brochure");
      ctx.llm.push({
        replies: [
          "Aquí tienes el brochure.",
          "¿Es para vivir o para invertir?",
        ],
        sendFileIds: [pdf.id],
      });

      await expect(processThread(ctx, threadId)).resolves.toBe("replied");

      expect(sends(usedChannel)).toEqual([
        "Aquí tienes el brochure.",
        "¿Es para vivir o para invertir?",
      ]);
      const stored = await outbound(threadId);
      expect(stored.map((m) => [m.type, m.status])).toEqual([
        ["text", "sent"],
        ["document", "failed"],
        ["text", "sent"],
      ]);
      expect(stored[1]!.error).toBeTruthy();
      const thread = await db.thread.findUniqueOrThrow({
        where: { id: threadId },
      });
      expect(thread.needsHuman).toBe(false);
      expect(thread.lastMessagePreview).toBe("¿Es para vivir o para invertir?");
    },
  );

  it("keeps a sent file and flags needsHuman when the closing question fails to send", async () => {
    const channel = new FakeChannel();
    const originalSendText = channel.sendText.bind(channel);
    let textCalls = 0;
    channel.sendText = async (input) => {
      textCalls += 1;
      if (textCalls === 2) throw new ChannelError("rate limited", 429, 429);
      return originalSendText(input);
    };
    ctx = createTestContext({
      now: () => now,
      integrations: { channelFor: () => channel },
    });
    const pdf = await publicPdf();
    const threadId = await leadWrites("Pásame el brochure");
    ctx.llm.push({
      replies: ["Aquí tienes el brochure.", "¿Es para vivir o para invertir?"],
      sendFileIds: [pdf.id],
    });

    await expect(processThread(ctx, threadId)).resolves.toBe("send_failed");

    expect(sends(channel)).toEqual([
      "Aquí tienes el brochure.",
      "[document] Brochure.pdf",
    ]);
    const stored = await outbound(threadId);
    expect(stored.map((m) => [m.type, m.status])).toEqual([
      ["text", "sent"],
      ["document", "sent"],
      ["text", "failed"],
    ]);
    const thread = await db.thread.findUniqueOrThrow({
      where: { id: threadId },
    });
    expect(thread.needsHuman).toBe(true);
    expect(thread.needsHumanReason).toContain("send_failed");
  });
});

describe("automatic 24h follow-ups, no_response sweep, and CRM consistency (LUI-17, LUI-18, LUI-20)", () => {
  it("sends a contextual follow-up after delayHours within 24h, then marks no_response after noResponseHours", async () => {
    const pubPath = `${companyId}/folleto-followup.pdf`;
    await ctx.storage.upload(pubPath, makePdf("Folleto"), "application/pdf");
    const pubFile = await db.knowledgeFile.create({
      data: {
        companyId,
        name: "Folleto.pdf",
        nameKey: "folleto.pdf",
        format: "pdf",
        mimeType: "application/pdf",
        sizeBytes: 100,
        sha256: "fu-pub-1",
        text: "Folleto",
        charCount: 7,
        visibility: "public",
        storagePath: pubPath,
      },
    });

    ctx.llm.push({ reply: "¡Hola! ¿Qué buscás?" });
    const recorded = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, { body: "Hola", sentAt: now }),
    );
    if (recorded.status !== "recorded") throw new Error(recorded.status);
    await processThread(ctx, recorded.threadId);

    // 5 hours later: follow-up fires.
    now = new Date(now.getTime() + 5 * 3_600_000);
    ctx.llm.push({ reply: "¿Te quedó alguna duda sobre nuestras opciones?" });
    const firstSweep = await sweepOnce(ctx);
    expect(firstSweep.followUpsSent).toBe(1);
    expect(firstSweep.markedNoResponse).toBe(0);

    const afterFollowUp = await db.thread.findUniqueOrThrow({
      where: { id: recorded.threadId },
    });
    expect(afterFollowUp.followUpCount).toBe(1);
    expect(afterFollowUp.stage).toBe("qualifying");
    expect(ctx.llm.calls[1]!.turnContext).toContain(
      "has not replied for about 5 hour(s)",
    );
    // Critical #1: follow-up turn must end with a `user` message for Anthropic forced tool_choice.
    expect(ctx.llm.calls[1]!.messages.at(-1)?.role).toBe("user");
    // Follow-up must forward sendableFiles so submit_turn keeps the same cached tool schema.
    expect(ctx.llm.calls[1]!.scenario.sendableFiles?.map((f) => f.id)).toEqual([
      pubFile.id,
    ]);

    // 2 hours later: maxCount=1 already reached, no second follow-up.
    now = new Date(now.getTime() + 2 * 3_600_000);
    const secondSweep = await sweepOnce(ctx);
    expect(secondSweep.followUpsSent).toBe(0);

    // 25 hours after last message: transitions to no_response.
    now = new Date(now.getTime() + 25 * 3_600_000);
    const thirdSweep = await sweepOnce(ctx);
    expect(thirdSweep.markedNoResponse).toBe(1);
    const inactive = await db.thread.findUniqueOrThrow({
      where: { id: recorded.threadId },
    });
    expect(inactive.stage).toBe("no_response");

    // Lead replies later: resets followUpCount & lastFollowUpAt and returns to state=qualify (#12, #13).
    ctx.llm.push({ reply: "¡Hola de nuevo! Contame tu presupuesto." });
    await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.back",
        body: "Perdón la demora, sigo interesado",
        sentAt: now,
      }),
    );
    await processThread(ctx, recorded.threadId);
    const revived = await db.thread.findUniqueOrThrow({
      where: { id: recorded.threadId },
    });
    expect(revived.followUpCount).toBe(0);
    expect(revived.lastFollowUpAt).toBeNull();
    expect(revived.stage).toBe("qualifying");
    expect(revived.state).toBe("qualify");
  });

  it("stops retrying failed or flagged follow-ups and records usage (Critical #2)", async () => {
    ctx.llm.push({ reply: "¡Hola! ¿Qué buscás?" });
    const recorded = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.fu-fail",
        from: "59899111999",
        body: "Hola",
        sentAt: now,
      }),
    );
    if (recorded.status !== "recorded") throw new Error(recorded.status);
    await processThread(ctx, recorded.threadId);

    // 5 hours later: follow-up hits forbiddenTopic -> must record usage and cap attempts so next sweep skips it.
    now = new Date(now.getTime() + 5 * 3_600_000);
    ctx.llm.push({
      reply: "Renta 10%",
      forbiddenTopic: "Rentabilidad futura",
    });
    const first = await sweepOnce(ctx);
    expect(first.followUpsSent).toBe(0);
    const after = await db.thread.findUniqueOrThrow({
      where: { id: recorded.threadId },
    });
    expect(after.followUpCount).toBe(1);
    expect(after.lastFollowUpAt).not.toBeNull();
    expect(
      await db.llmUsage.count({ where: { threadId: recorded.threadId } }),
    ).toBe(2);

    // Next 30s tick must NOT call the LLM again.
    now = new Date(now.getTime() + 30_000);
    const second = await sweepOnce(ctx);
    expect(second.followUpsSent).toBe(0);
    expect(ctx.llm.calls).toHaveLength(2);
  });

  it("blocks SVG/HTML manual uploads, sets safe download headers, preserves referenced binaries, and converts WebP to native WhatsApp image (#4, #5, #14, #17)", async () => {
    const thread = await db.thread.create({
      data: {
        companyId,
        phone: "+59899111444",
        waId: "59899111444",
        lastInboundAt: now,
        lastMessageAt: now,
      },
    });
    // #4: SVG and HTML direct uploads rejected.
    await request(app)
      .post(`/internal/threads/${thread.id}/messages`)
      .set(asAna)
      .attach("file", Buffer.from("<svg><script>alert(1)</script></svg>"), {
        filename: "xss.svg",
        contentType: "image/svg+xml",
      })
      .expect(415);
    await request(app)
      .post(`/internal/threads/${thread.id}/messages`)
      .set(asAna)
      .attach("file", Buffer.from("<html><script>alert(1)</script></html>"), {
        filename: "xss.html",
        contentType: "text/html",
      })
      .expect(415);

    // Real WebP is converted to JPEG and sent as a native WhatsApp image.
    const webpBytes = await sharp({
      create: {
        width: 32,
        height: 32,
        channels: 4,
        background: { r: 20, g: 120, b: 220, alpha: 1 },
      },
    })
      .webp()
      .toBuffer();
    const sentWebp = await request(app)
      .post(`/internal/threads/${thread.id}/messages`)
      .set(asAna)
      .attach("file", webpBytes, "render.webp")
      .expect(201);
    expect(sentWebp.body.message).toMatchObject({
      type: "image",
      media: { mimeType: "image/jpeg" },
    });
    expect(ctx.integrations.fakes.channel.sent.at(-1)).toMatchObject({
      kind: "image",
      mimeType: "image/jpeg",
    });

    // #4: Safe headers on download.
    const dl = await request(app)
      .get(
        `/internal/threads/${thread.id}/messages/${sentWebp.body.message.id}/media`,
      )
      .set(asAna)
      .expect(200);
    expect(dl.headers["x-content-type-options"]).toBe("nosniff");
    expect(dl.headers["content-security-policy"]).toBe(
      "default-src 'none'; sandbox",
    );

    // #5: Deleting a KnowledgeFile that was sent in a conversation keeps the binary for the message;
    // deleting the thread then removes it from storage.
    const uploadedPdf = await request(app)
      .post("/internal/knowledge/files")
      .set(asAna)
      .field("visibility", "public")
      .attach("file", makePdf("Folleto"), "folleto.pdf")
      .expect(201);
    const kfileId = uploadedPdf.body.file.id as string;
    const sentKfile = await request(app)
      .post(`/internal/threads/${thread.id}/messages`)
      .set(asAna)
      .send({ knowledgeFileId: kfileId })
      .expect(201);
    await request(app)
      .delete(`/internal/knowledge/files/${kfileId}`)
      .set(asAna)
      .expect(204);
    await request(app)
      .get(
        `/internal/threads/${thread.id}/messages/${sentKfile.body.message.id}/media`,
      )
      .set(asAna)
      .expect(200);

    // #17: Re-uploading an existing internal file with visibility=public preserves internal.
    await request(app)
      .post("/internal/knowledge/files")
      .set(asAna)
      .attach("file", makePdf("Interno v1"), "secreto.pdf")
      .expect(201);
    const replaced = await request(app)
      .post("/internal/knowledge/files")
      .set(asAna)
      .field("visibility", "public")
      .attach("file", makePdf("Interno v2"), "secreto.pdf")
      .expect(200);
    expect(replaced.body.file.visibility).toBe("internal");
  });

  it("keeps HubSpot status consistent with Etapa when a to_contact lead says not_interested (LUI-18)", async () => {
    const thread = await db.thread.create({
      data: {
        companyId,
        phone: "+59899111222",
        waId: "59899111222",
        state: "answer",
        stage: "to_contact",
        collected: {
          interest: "2 dormitorios",
          budget: "USD 150.000",
          knowsProjects: "No",
        },
        callTime: "mañana",
        handedOffAt: now,
        lastInboundAt: now,
        lastMessageAt: now,
      },
    });
    ctx.llm.push({
      intent: "not_interested",
      reply: "Entendido, quedamos a las órdenes.",
    });
    await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.ni",
        body: "Al final por ahora no, gracias",
        sentAt: now,
      }),
    );
    await processThread(ctx, thread.id);
    await settle(ctx);

    const updated = await db.thread.findUniqueOrThrow({
      where: { id: thread.id },
    });
    expect(updated.stage).toBe("to_contact");
    expect(updated.state).toBe("answer");

    const crmSummary =
      ctx.integrations.fakes.crm.contacts.get("+59899111222")?.lead.summary;
    expect(crmSummary).toContain("Estado: Derivado a asesor");
    expect(crmSummary).toContain("Etapa: Por contactar");
    expect(crmSummary).not.toContain("Cerrado, sin interés");
  });
});

async function makeOversizedJpeg(): Promise<Buffer> {
  const width = 1600;
  const height = 1600;
  const raw = randomBytes(width * height * 3);
  const buffer = await sharp(raw, {
    raw: { width, height, channels: 3 },
  })
    .jpeg({ quality: 100, chromaSubsampling: "4:4:4" })
    .toBuffer();
  if (buffer.length <= MAX_WHATSAPP_IMAGE_BYTES) {
    throw new Error(`expected > 5 MiB JPEG fixture, got ${buffer.length}`);
  }
  return buffer;
}

describe("WhatsApp image compression and outbound failure reporting", () => {
  it("compresses > 5 MiB JPEG on Conocimiento upload to a native WhatsApp image", async () => {
    const oversized = await makeOversizedJpeg();
    const res = await request(app)
      .post("/internal/knowledge/files")
      .set(asAna)
      .attach("file", oversized, "Patio.jpg")
      .expect(201);

    expect(res.body.file).toMatchObject({
      name: "Patio.jpg",
      format: "jpg",
      mimeType: "image/jpeg",
      visibility: "public",
    });
    expect(res.body.file.sizeBytes).toBeLessThanOrEqual(
      MAX_WHATSAPP_IMAGE_BYTES,
    );
    const storedRow = await db.knowledgeFile.findUniqueOrThrow({
      where: { id: res.body.file.id },
    });
    const stored = await ctx.storage.download(storedRow.storagePath!);
    expect(stored.data.length).toBeLessThanOrEqual(MAX_WHATSAPP_IMAGE_BYTES);
  });

  it("compresses an already-stored > 5 MiB JPEG on the fly when sent by assistant or operator", async () => {
    const oversized = await makeOversizedJpeg();
    const storagePath = `${companyId}/knowledge/legacy-Patio.jpg`;
    await ctx.storage.upload(storagePath, oversized, "image/jpeg");
    const legacyPhoto = await db.knowledgeFile.create({
      data: {
        companyId,
        name: "Patio.jpg",
        nameKey: "patio.jpg",
        format: "jpg",
        mimeType: "image/jpeg",
        sizeBytes: oversized.length,
        sha256: "legacy-patio",
        text: "",
        charCount: 0,
        visibility: "public",
        includeInPrompt: false,
        storagePath,
      },
    });

    ctx.llm.push({
      replies: ["Te comparto la foto del patio."],
      sendFileIds: [legacyPhoto.id],
    });
    const recorded = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.patio-1",
        body: "Mostrame el patio",
        sentAt: now,
      }),
    );
    if (recorded.status !== "recorded") throw new Error(recorded.status);
    await expect(processThread(ctx, recorded.threadId)).resolves.toBe(
      "replied",
    );

    const botMediaSend = ctx.integrations.fakes.channel.sent.find(
      (s) => s.fileName === "Patio.jpg",
    );
    expect(botMediaSend).toMatchObject({
      kind: "image",
      mimeType: "image/jpeg",
    });
    expect(botMediaSend!.sizeBytes).toBeLessThanOrEqual(
      MAX_WHATSAPP_IMAGE_BYTES,
    );

    const manualRes = await request(app)
      .post(`/internal/threads/${recorded.threadId}/messages`)
      .set(asAna)
      .send({ knowledgeFileId: legacyPhoto.id })
      .expect(201);
    expect(manualRes.body.message).toMatchObject({
      type: "image",
      status: "sent",
      media: { mimeType: "image/jpeg" },
    });
    const manualMediaSend = ctx.integrations.fakes.channel.sent.at(-1);
    expect(manualMediaSend).toMatchObject({
      kind: "image",
      mimeType: "image/jpeg",
    });
    expect(manualMediaSend!.sizeBytes).toBeLessThanOrEqual(
      MAX_WHATSAPP_IMAGE_BYTES,
    );
  });

  it("stores uploaded Conocimiento WebP as .jpg with matching download headers and keeps legacy stored WebP downloadable", async () => {
    const webpBytes = await sharp({
      create: {
        width: 48,
        height: 48,
        channels: 4,
        background: { r: 60, g: 140, b: 90, alpha: 1 },
      },
    })
      .webp()
      .toBuffer();

    const uploaded = await request(app)
      .post("/internal/knowledge/files")
      .set(asAna)
      .attach("file", webpBytes, "Render.webp")
      .expect(201);
    expect(uploaded.body.file).toMatchObject({
      name: "Render.jpg",
      format: "jpg",
      mimeType: "image/jpeg",
      visibility: "public",
    });

    const dlKnowledge = await request(app)
      .get(`/internal/knowledge/files/${uploaded.body.file.id}/download`)
      .set(asAna)
      .expect(200);
    expect(dlKnowledge.headers["content-type"]).toContain("image/jpeg");
    expect(dlKnowledge.headers["content-disposition"]).toContain("Render.jpg");

    const reuploaded = await request(app)
      .post("/internal/knowledge/files")
      .set(asAna)
      .attach("file", webpBytes, "Render.webp")
      .expect(200);
    expect(reuploaded.body).toMatchObject({
      replaced: true,
      file: { id: uploaded.body.file.id, name: "Render.jpg" },
    });

    // Legacy KnowledgeFile already stored as raw WebP before this PR: WhatsApp gets JPEG,
    // while panel media download serves the stored WebP bytes with image/webp.
    const legacyPath = `${companyId}/knowledge/legacy-render.webp`;
    await ctx.storage.upload(legacyPath, webpBytes, "image/webp");
    const legacyWebp = await db.knowledgeFile.create({
      data: {
        companyId,
        name: "LegacyRender.webp",
        nameKey: "legacyrender.webp",
        format: "webp",
        mimeType: "image/webp",
        sizeBytes: webpBytes.length,
        sha256: "legacy-webp-1",
        text: "",
        charCount: 0,
        visibility: "public",
        includeInPrompt: false,
        storagePath: legacyPath,
      },
    });

    ctx.llm.push({
      replies: ["Te envío el render."],
      sendFileIds: [legacyWebp.id],
    });
    const rec = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.legacy-webp-1",
        body: "Mostrame el render",
        sentAt: now,
      }),
    );
    if (rec.status !== "recorded") throw new Error(rec.status);
    await expect(processThread(ctx, rec.threadId)).resolves.toBe("replied");

    expect(ctx.integrations.fakes.channel.sent.at(-1)).toMatchObject({
      kind: "image",
      mimeType: "image/jpeg",
      fileName: "LegacyRender.jpg",
    });
    const botMsg = await db.message.findFirstOrThrow({
      where: { threadId: rec.threadId, type: "image" },
    });
    expect(botMsg.mediaMimeType).toBe("image/webp");
    expect(botMsg.mediaFileName).toBe("LegacyRender.webp");
    const dlBotMsg = await request(app)
      .get(`/internal/threads/${rec.threadId}/messages/${botMsg.id}/media`)
      .set(asAna)
      .expect(200);
    expect(dlBotMsg.headers["content-type"]).toContain("image/webp");

    const manualRes = await request(app)
      .post(`/internal/threads/${rec.threadId}/messages`)
      .set(asAna)
      .send({ knowledgeFileId: legacyWebp.id })
      .expect(201);
    expect(manualRes.body.message).toMatchObject({
      type: "image",
      status: "sent",
      media: { mimeType: "image/webp", fileName: "LegacyRender.webp" },
    });
    expect(ctx.integrations.fakes.channel.sent.at(-1)).toMatchObject({
      kind: "image",
      mimeType: "image/jpeg",
      fileName: "LegacyRender.jpg",
    });
    const dlManualMsg = await request(app)
      .get(
        `/internal/threads/${rec.threadId}/messages/${manualRes.body.message.id}/media`,
      )
      .set(asAna)
      .expect(200);
    expect(dlManualMsg.headers["content-type"]).toContain("image/webp");
  });

  it("reports outbound WhatsApp send failures to Sentry across bot, follow-up, and manual sends", async () => {
    const channel = new FakeChannel();
    const mediaErr = new ChannelError(
      "(#100) Invalid parameter: Media file size too big",
      100,
      400,
    );
    const textErr = new ChannelError("rate limited", 429, 429);
    const templateErr = new ChannelError("template rejected", 132000, 400);
    channel.sendMedia = async () => {
      throw mediaErr;
    };
    channel.sendTemplate = async () => {
      throw templateErr;
    };

    ctx = createTestContext({
      now: () => now,
      integrations: { channelFor: () => channel },
    });
    app = createApp(ctx);

    const pubPath = `${companyId}/pub-fail.pdf`;
    await ctx.storage.upload(pubPath, makePdf("Brochure"), "application/pdf");
    const pubFile = await db.knowledgeFile.create({
      data: {
        companyId,
        name: "Brochure.pdf",
        nameKey: "brochure.pdf",
        format: "pdf",
        mimeType: "application/pdf",
        sizeBytes: 100,
        sha256: "pub-fail-1",
        text: "",
        charCount: 0,
        visibility: "public",
        includeInPrompt: false,
        storagePath: pubPath,
      },
    });

    // 1) Bot public file send failure reports to Sentry.
    ctx.llm.push({
      replies: ["Te paso el brochure."],
      sendFileIds: [pubFile.id],
    });
    const rec = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.sentry-1",
        body: "Brochure por favor",
        sentAt: now,
      }),
    );
    if (rec.status !== "recorded") throw new Error(rec.status);
    await processThread(ctx, rec.threadId);
    expect(reportErrorMock).toHaveBeenCalledWith(
      mediaErr,
      expect.objectContaining({
        job: "whatsapp_send_media",
        companyId,
        threadId: rec.threadId,
        fileId: pubFile.id,
      }),
    );

    // 2) Follow-up sendText failure reports to Sentry.
    reportErrorMock.mockClear();
    channel.sendText = async () => {
      throw textErr;
    };
    now = new Date(now.getTime() + 5 * 3_600_000);
    ctx.llm.push({ reply: "¿Seguís interesado?" });
    await sweepOnce(ctx);
    expect(reportErrorMock).toHaveBeenCalledWith(
      textErr,
      expect.objectContaining({
        job: "whatsapp_follow_up",
        companyId,
        threadId: rec.threadId,
      }),
    );

    // 3) Bot text send failure reports to Sentry.
    reportErrorMock.mockClear();
    ctx.llm.push({ reply: "Claro." });
    await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.sentry-2",
        body: "Sí",
        sentAt: now,
      }),
    );
    await processThread(ctx, rec.threadId);
    expect(reportErrorMock).toHaveBeenCalledWith(
      textErr,
      expect.objectContaining({
        job: "whatsapp_send_text",
        companyId,
        threadId: rec.threadId,
      }),
    );

    // 4) Manual message send failure reports to Sentry, while MissingIntegrationError does not.
    reportErrorMock.mockClear();
    await request(app)
      .post(`/internal/threads/${rec.threadId}/messages`)
      .set(asAna)
      .send({ body: "Hola desde panel" })
      .expect(201);
    expect(reportErrorMock).toHaveBeenCalledWith(
      textErr,
      expect.objectContaining({
        job: "whatsapp_manual_text",
        companyId,
        threadId: rec.threadId,
      }),
    );

    // 5) Manual template send failure reports to Sentry.
    reportErrorMock.mockClear();
    await request(app)
      .post(`/internal/threads/${rec.threadId}/templates`)
      .set(asAna)
      .send({
        name: "recordatorio_cita",
        language: "es",
        parameters: ["Ana", "martes"],
      })
      .expect(201);
    expect(reportErrorMock).toHaveBeenCalledWith(
      templateErr,
      expect.objectContaining({
        job: "whatsapp_manual_template",
        companyId,
        threadId: rec.threadId,
        template: "recordatorio_cita",
      }),
    );

    // 6) MissingIntegrationError on manual send does NOT spam Sentry.
    reportErrorMock.mockClear();
    const missingCtx = createTestContext({
      now: () => now,
      integrations: {
        channelFor: () => {
          throw new MissingIntegrationError("whatsapp");
        },
      },
    });
    const missingApp = createApp(missingCtx);
    await request(missingApp)
      .post(`/internal/threads/${rec.threadId}/messages`)
      .set(asAna)
      .send({ body: "Sin integración" })
      .expect(201);
    expect(reportErrorMock).not.toHaveBeenCalled();
  });
});

describe("transient WhatsApp 5xx / #131000 follow-up retries", () => {
  const MIN_MS = 60 * 1000;
  const HOUR_MS = 60 * MIN_MS;

  it("defers a follow-up on transient HTTP 500 #131000 and sends it once WhatsApp recovers", async () => {
    const channel = new FakeChannel();
    const baseSendText = channel.sendText.bind(channel);
    let failFollowUp = false;
    channel.sendText = async (input) => {
      if (failFollowUp) {
        throw new ChannelError("(#131000) Something went wrong", 131000, 500);
      }
      return baseSendText(input);
    };

    ctx = createTestContext({
      now: () => now,
      integrations: { channelFor: () => channel },
    });

    ctx.llm.push({ reply: "¡Hola! ¿Qué buscás?" });
    const rec = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.fu-500-recover",
        from: "59899479974",
        body: "Hola, quiero info",
        sentAt: now,
      }),
    );
    if (rec.status !== "recorded") throw new Error(rec.status);
    await processThread(ctx, rec.threadId);

    // 4h1m later: follow-up hits transient Meta 500 #131000.
    failFollowUp = true;
    now = new Date(now.getTime() + 4 * HOUR_MS + MIN_MS);
    ctx.llm.push({
      reply: "¿Pudiste ver la info? Contame qué presupuesto buscás.",
    });
    const firstSweep = await sweepOnce(ctx);
    expect(firstSweep.followUpsSent).toBe(0);

    // Must not burn followUpCount, must not write a failed Message yet, must record usage,
    // and must not spam Sentry while retries remain.
    const afterFirstFail = await db.thread.findUniqueOrThrow({
      where: { id: rec.threadId },
    });
    expect(afterFirstFail.followUpCount).toBe(0);
    expect(
      await db.message.count({
        where: { threadId: rec.threadId, status: "failed" },
      }),
    ).toBe(0);
    expect(await db.llmUsage.count({ where: { threadId: rec.threadId } })).toBe(
      2,
    );
    expect(reportErrorMock).not.toHaveBeenCalled();

    // 30s later: still in backoff, sweeper must NOT loop or call the LLM again.
    now = new Date(now.getTime() + 30_000);
    await sweepOnce(ctx);
    expect(ctx.llm.calls).toHaveLength(2);

    // 5m later: WhatsApp recovered, sweeper retries and delivers the follow-up.
    failFollowUp = false;
    now = new Date(now.getTime() + 5 * MIN_MS);
    ctx.llm.push({
      reply: "¿Te quedó alguna duda? Contame tu rango de precios.",
    });
    const recoverySweep = await sweepOnce(ctx);
    expect(recoverySweep.followUpsSent).toBe(1);

    const afterSuccess = await db.thread.findUniqueOrThrow({
      where: { id: rec.threadId },
    });
    expect(afterSuccess.followUpCount).toBe(1);
    expect(
      await db.message.count({
        where: { threadId: rec.threadId, status: "failed" },
      }),
    ).toBe(0);
    expect(
      await db.message.count({
        where: {
          threadId: rec.threadId,
          direction: "outbound",
          status: "sent",
        },
      }),
    ).toBe(2);
    expect(reportErrorMock).not.toHaveBeenCalled();
  });

  it("records one failed message, consumes followUpCount, and reports to Sentry once transient retries are exhausted", async () => {
    const channel = new FakeChannel();
    const baseSendText = channel.sendText.bind(channel);
    let failFollowUp = false;
    const err500 = new ChannelError(
      "(#131000) Something went wrong",
      131000,
      500,
    );
    channel.sendText = async (input) => {
      if (failFollowUp) throw err500;
      return baseSendText(input);
    };

    ctx = createTestContext({
      now: () => now,
      integrations: { channelFor: () => channel },
    });

    ctx.llm.push({ reply: "¡Hola! ¿Qué buscás?" });
    const rec = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.fu-500-exhaust",
        from: "59899808495",
        body: "Hola",
        sentAt: now,
      }),
    );
    if (rec.status !== "recorded") throw new Error(rec.status);
    await processThread(ctx, rec.threadId);

    failFollowUp = true;
    // Attempt 1 (T+4h1m) -> schedules +5m.
    now = new Date(now.getTime() + 4 * HOUR_MS + MIN_MS);
    ctx.llm.push({ reply: "Seguimiento 1" });
    await sweepOnce(ctx);

    // Attempt 2 (+5m) -> schedules +15m.
    now = new Date(now.getTime() + 5 * MIN_MS);
    ctx.llm.push({ reply: "Seguimiento 2" });
    await sweepOnce(ctx);

    // Attempt 3 (+15m) -> schedules +60m.
    now = new Date(now.getTime() + 15 * MIN_MS);
    ctx.llm.push({ reply: "Seguimiento 3" });
    await sweepOnce(ctx);
    expect(reportErrorMock).not.toHaveBeenCalled();
    expect(
      await db.message.count({
        where: { threadId: rec.threadId, status: "failed" },
      }),
    ).toBe(0);

    // Attempt 4 (+60m) -> retries exhausted: records failed Message, increments followUpCount, reports to Sentry.
    now = new Date(now.getTime() + 60 * MIN_MS);
    ctx.llm.push({ reply: "Seguimiento final" });
    await sweepOnce(ctx);

    const exhausted = await db.thread.findUniqueOrThrow({
      where: { id: rec.threadId },
    });
    expect(exhausted.followUpCount).toBe(1);
    const failedMessages = await db.message.findMany({
      where: { threadId: rec.threadId, status: "failed" },
    });
    expect(failedMessages).toHaveLength(1);
    expect(failedMessages[0]!.error).toContain("131000");
    expect(reportErrorMock).toHaveBeenCalledTimes(1);
    expect(reportErrorMock).toHaveBeenCalledWith(
      err500,
      expect.objectContaining({
        job: "whatsapp_follow_up",
        companyId,
        threadId: rec.threadId,
        attempts: 4,
      }),
    );

    // Further sweeps must not retry again.
    now = new Date(now.getTime() + 2 * HOUR_MS);
    await sweepOnce(ctx);
    expect(ctx.llm.calls).toHaveLength(5);
  });

  it("fails immediately without deferring when the retry backoff would exceed the 24h reply window", async () => {
    const channel = new FakeChannel();
    const baseSendText = channel.sendText.bind(channel);
    let failFollowUp = false;
    const err500 = new ChannelError(
      "(#131000) Something went wrong",
      131000,
      500,
    );
    channel.sendText = async (input) => {
      if (failFollowUp) throw err500;
      return baseSendText(input);
    };

    ctx = createTestContext({
      now: () => now,
      integrations: { channelFor: () => channel },
    });

    ctx.llm.push({ reply: "¡Hola! ¿Qué buscás?" });
    const rec = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.fu-500-window",
        from: "59898924211",
        body: "Hola",
        sentAt: now,
      }),
    );
    if (rec.status !== "recorded") throw new Error(rec.status);
    await processThread(ctx, rec.threadId);

    // Jump to 23h25m (5 minutes before the 23.5h follow-up cutoff; a +5m retry falls inside the 2m sweep buffer).
    failFollowUp = true;
    now = new Date(now.getTime() + 23 * HOUR_MS + 25 * MIN_MS);
    ctx.llm.push({ reply: "Último seguimiento" });
    await sweepOnce(ctx);

    const after = await db.thread.findUniqueOrThrow({
      where: { id: rec.threadId },
    });
    expect(after.followUpCount).toBe(1);
    expect(
      await db.message.count({
        where: { threadId: rec.threadId, status: "failed" },
      }),
    ).toBe(1);
    expect(reportErrorMock).toHaveBeenCalledTimes(1);
  });

  it("cancels pending follow-up retry state when the lead replies during backoff", async () => {
    const channel = new FakeChannel();
    const baseSendText = channel.sendText.bind(channel);
    let failFollowUp = false;
    channel.sendText = async (input) => {
      if (failFollowUp) {
        throw new ChannelError("(#131000) Something went wrong", 131000, 500);
      }
      return baseSendText(input);
    };

    ctx = createTestContext({
      now: () => now,
      integrations: { channelFor: () => channel },
    });

    ctx.llm.push({ reply: "¡Hola! ¿Qué buscás?" });
    const rec = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.fu-500-reply-1",
        from: "59899123123",
        body: "Hola",
        sentAt: now,
      }),
    );
    if (rec.status !== "recorded") throw new Error(rec.status);
    await processThread(ctx, rec.threadId);

    // Follow-up fails transiently at T+4h1m -> schedules +5m retry.
    failFollowUp = true;
    now = new Date(now.getTime() + 4 * HOUR_MS + MIN_MS);
    ctx.llm.push({ reply: "¿Seguís interesado?" });
    await sweepOnce(ctx);

    // Lead replies 2m later while backoff is pending.
    failFollowUp = false;
    now = new Date(now.getTime() + 2 * MIN_MS);
    ctx.llm.push({ reply: "¡Genial! Te cuento opciones." });
    await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.fu-500-reply-2",
        from: "59899123123",
        body: "Sí, busco 2 dormitorios",
        sentAt: now,
      }),
    );
    await processThread(ctx, rec.threadId);

    // 5m after the failed follow-up (only 3m after lead's reply): no stale follow-up fires.
    now = new Date(now.getTime() + 5 * MIN_MS);
    const sweep = await sweepOnce(ctx);
    expect(sweep.followUpsSent).toBe(0);
    expect(ctx.llm.calls).toHaveLength(3);
  });

  it("resets follow-up retry attempts on manual takeover so a resumed thread keeps its full retry budget", async () => {
    const channel = new FakeChannel();
    const baseSendText = channel.sendText.bind(channel);
    let failFollowUp = false;
    channel.sendText = async (input) => {
      if (failFollowUp) {
        throw new ChannelError("(#131000) Something went wrong", 131000, 500);
      }
      return baseSendText(input);
    };

    ctx = createTestContext({
      now: () => now,
      integrations: { channelFor: () => channel },
    });
    app = createApp(ctx);

    ctx.llm.push({ reply: "¡Hola! ¿Qué buscás?" });
    const rec = await recordInboundMessage(
      ctx,
      inbound(phoneNumberId, {
        waMessageId: "wamid.fu-500-takeover",
        from: "59899123456",
        body: "Hola",
        sentAt: now,
      }),
    );
    if (rec.status !== "recorded") throw new Error(rec.status);
    await processThread(ctx, rec.threadId);

    // Exhaust 3 transient attempts so followUpAttempts reaches 3.
    failFollowUp = true;
    now = new Date(now.getTime() + 4 * HOUR_MS + MIN_MS);
    ctx.llm.push({ reply: "Seguimiento 1" });
    await sweepOnce(ctx);
    now = new Date(now.getTime() + 5 * MIN_MS);
    ctx.llm.push({ reply: "Seguimiento 2" });
    await sweepOnce(ctx);
    now = new Date(now.getTime() + 15 * MIN_MS);
    ctx.llm.push({ reply: "Seguimiento 3" });
    await sweepOnce(ctx);

    // Advisor sends a manual reply and later resumes the assistant without a new lead reply.
    failFollowUp = false;
    now = new Date(now.getTime() + 5 * MIN_MS);
    await request(app)
      .post(`/internal/threads/${rec.threadId}/messages`)
      .set(asAna)
      .send({ body: "Hola, te escribo por tu consulta." })
      .expect(201);
    await request(app)
      .post(`/internal/threads/${rec.threadId}/resume`)
      .set(asAna)
      .expect(200);

    // 4h1m later: a single transient 500 must schedule a retry instead of burning followUpCount.
    failFollowUp = true;
    now = new Date(now.getTime() + 4 * HOUR_MS + MIN_MS);
    ctx.llm.push({ reply: "Seguimiento tras pausa" });
    await sweepOnce(ctx);

    const afterTakeoverFail = await db.thread.findUniqueOrThrow({
      where: { id: rec.threadId },
    });
    expect(afterTakeoverFail.followUpCount).toBe(0);
    expect(reportErrorMock).not.toHaveBeenCalled();
  });
});
