import { describe, expect, it, vi } from "vitest";
import {
  ChannelError,
  whatsappRecipientFor,
} from "../../src/integrations/whatsapp/channel.js";
import {
  createKapsoChannel,
  downloadKapsoMedia,
  parseAllowedMediaUrl,
} from "../../src/integrations/whatsapp/kapso/kapso-channel.js";
import { checkKapsoConnection } from "../../src/integrations/whatsapp/kapso/kapso-connection.js";
import {
  findApprovedKapsoTemplate,
  KapsoTemplatesError,
  listApprovedKapsoTemplates,
} from "../../src/integrations/whatsapp/kapso/kapso-templates.js";
import {
  isValidKapsoSignature,
  signKapsoWebhook,
} from "../../src/integrations/whatsapp/kapso/kapso-signature.js";
import { parseKapsoWebhook } from "../../src/integrations/whatsapp/kapso/kapso-webhook.js";
import {
  buildTemplateBodyParameters,
  parseMetaTemplate,
  renderTemplateText,
  sanitizeTemplateParameter,
  TemplateParameterError,
} from "../../src/integrations/whatsapp/templates.js";

const RECEIVED = "whatsapp.message.received";

/** Shapes copied from https://docs.kapso.ai/docs/platform/webhooks/message-events. */
const receivedEvent = (message: Record<string, unknown>) => ({
  message: {
    id: "wamid.123",
    timestamp: "1730092800",
    type: "text",
    from: "16315551181",
    text: { body: " Hello " },
    kapso: {
      direction: "inbound",
      status: "received",
      processing_status: "pending",
      origin: "cloud_api",
      has_media: false,
      content: "Hello",
    },
    ...message,
  },
  conversation: {
    id: "conv_123",
    contact_name: "John Doe",
    phone_number: "16315551181",
    phone_number_id: "123456789012345",
  },
  is_new_conversation: true,
  phone_number_id: "123456789012345",
});

describe("parseKapsoWebhook", () => {
  it("reads Kapso's documented message.received payload", () => {
    expect(parseKapsoWebhook(RECEIVED, receivedEvent({}))).toEqual({
      messages: [
        {
          phoneNumberId: "123456789012345",
          waMessageId: "wamid.123",
          from: "16315551181",
          profileName: "John Doe",
          type: "text",
          body: "Hello",
          sentAt: new Date(1730092800 * 1000),
        },
      ],
      outboundEchoes: [],
      statuses: [],
      withoutSender: 0,
      withoutRecipient: 0,
    });
  });

  it("reads the batch envelope, where the phone is only on the conversation", () => {
    const item = (id: string, body: string) => ({
      message: {
        id,
        timestamp: "1730092801",
        type: "text",
        text: { body },
        kapso: {
          direction: "inbound",
          origin: "cloud_api",
          phone_number: "+15551234567",
          phone_number_id: "123456789012345",
        },
      },
      conversation: {
        id: "conv_123",
        phone_number: "+15551234567",
        phone_number_id: "123456789012345",
      },
      phone_number_id: "123456789012345",
    });
    const { messages } = parseKapsoWebhook(undefined, {
      type: RECEIVED,
      batch: true,
      data: [item("wamid.111", "First"), item("wamid.112", "Second")],
      batch_info: { size: 2, window_ms: 5000 },
    });
    expect(
      messages.map(({ waMessageId, from, body }) => ({
        waMessageId,
        from,
        body,
      })),
    ).toEqual([
      { waMessageId: "wamid.111", from: "15551234567", body: "First" },
      { waMessageId: "wamid.112", from: "15551234567", body: "Second" },
    ]);
  });

  it("treats button and list replies as text, keeps captions, and ignores reactions", () => {
    const types = [
      { type: "button", button: { text: "Quiero info" } },
      {
        type: "interactive",
        interactive: {
          type: "button_reply",
          button_reply: { id: "b", title: "2 dormitorios" },
        },
      },
      { type: "image", image: { caption: "¿Cuánto sale?", id: "m" } },
      { type: "audio", audio: { id: "media" } },
      { type: "reaction", reaction: { emoji: "👍" } },
    ].map((message, index) =>
      receivedEvent({ ...message, id: `wamid.${index}`, text: undefined }),
    );
    const parsed = types.flatMap(
      (event) => parseKapsoWebhook(RECEIVED, event).messages,
    );
    expect(parsed.map(({ type, body }) => ({ type, body }))).toEqual([
      { type: "text", body: "Quiero info" },
      { type: "text", body: "2 dormitorios" },
      { type: "image", body: "¿Cuánto sale?" },
      { type: "audio", body: "" },
    ]);
  });

  it("still reads a message whose optional Kapso extras have an unexpected shape", () => {
    const event = receivedEvent({
      kapso: {
        direction: "inbound",
        origin: "cloud_api",
        content: 42,
        statuses: null,
      },
    });
    expect(
      parseKapsoWebhook(RECEIVED, event).messages.map((m) => m.body),
    ).toEqual(["Hello"]);
  });

  it("skips history sync, passive messages, and senders with no phone or BSUID", () => {
    const skipped = [
      receivedEvent({
        kapso: { direction: "inbound", origin: "history_sync" },
      }),
      receivedEvent({ kapso: { direction: "inbound", passive: true } }),
    ];
    for (const event of skipped)
      expect(parseKapsoWebhook(RECEIVED, event).messages).toEqual([]);

    const missingBoth = receivedEvent({ from: undefined });
    missingBoth.conversation.phone_number = undefined as unknown as string;
    expect(parseKapsoWebhook(RECEIVED, missingBoth)).toMatchObject({
      messages: [],
      withoutSender: 1,
    });
  });

  it("parses BSUID-only inbound messages (with username) and empty-string phone fallbacks", () => {
    const realBsuidPayload = {
      message: {
        id: "wamid.bsuid.1",
        text: { body: "Hola quiero comprar una propiedad" },
        type: "text",
        timestamp: "1795772351",
      },
      conversation: {
        id: "f598d2bc-79e7-4039-a1b2-07e919494d2a",
        status: "active",
        username: "n.c__17",
        phone_number_id: "1471388102717570",
        business_scoped_user_id: "CO.1602439504987482",
      },
      phone_number_id: "1471388102717570",
      is_new_conversation: true,
      type: RECEIVED,
    };
    expect(parseKapsoWebhook(RECEIVED, realBsuidPayload)).toEqual({
      messages: [
        {
          phoneNumberId: "1471388102717570",
          waMessageId: "wamid.bsuid.1",
          from: null,
          bsuid: "CO.1602439504987482",
          username: "n.c__17",
          profileName: null,
          type: "text",
          body: "Hola quiero comprar una propiedad",
          sentAt: new Date(1795772351 * 1000),
        },
      ],
      outboundEchoes: [],
      statuses: [],
      withoutSender: 0,
      withoutRecipient: 0,
    });

    const metaBsuid = receivedEvent({
      from: undefined,
      from_user_id: "US.13491208655302741918",
    });
    metaBsuid.conversation.phone_number = undefined as unknown as string;
    expect(parseKapsoWebhook(RECEIVED, metaBsuid)).toMatchObject({
      messages: [
        {
          from: null,
          bsuid: "US.13491208655302741918",
        },
      ],
      withoutSender: 0,
    });

    const emptyFrom = receivedEvent({ from: "" });
    expect(parseKapsoWebhook(RECEIVED, emptyFrom).messages[0]?.from).toBe(
      "16315551181",
    );

    // A BSUID placed in `from` or `phone_number` is never misparsed as phone digits.
    const bsuidInFrom = receivedEvent({
      from: "CO.573001234567",
      from_user_id: "CO.573001234567",
    });
    bsuidInFrom.conversation.phone_number = "CO.573001234567";
    expect(parseKapsoWebhook(RECEIVED, bsuidInFrom).messages[0]).toMatchObject({
      from: null,
      bsuid: "CO.573001234567",
    });

    // Falls back to parent_business_scoped_user_id when primary BSUID is absent.
    const parentBsuid = receivedEvent({
      from: undefined,
      from_parent_user_id: "US.ENT.1234567890",
    });
    parentBsuid.conversation.phone_number = undefined as unknown as string;
    expect(parseKapsoWebhook(RECEIVED, parentBsuid).messages[0]).toMatchObject({
      from: null,
      bsuid: "US.ENT.1234567890",
    });
  });

  it("maps status events to receipts and ignores other events and junk", () => {
    const outbound = {
      message: {
        id: "wamid.456",
        type: "text",
        to: "15551234567",
        kapso: { direction: "outbound", status: "delivered" },
      },
      conversation: { phone_number_id: "123456789012345" },
      phone_number_id: "123456789012345",
    };
    expect(
      parseKapsoWebhook("whatsapp.message.delivered", outbound).statuses,
    ).toEqual([
      {
        phoneNumberId: "123456789012345",
        waMessageId: "wamid.456",
        status: "delivered",
      },
    ]);
    expect(
      parseKapsoWebhook("whatsapp.message.failed", outbound).statuses,
    ).toEqual([
      {
        phoneNumberId: "123456789012345",
        waMessageId: "wamid.456",
        status: "failed",
      },
    ]);

    const failedFromMessageErrors = {
      ...outbound,
      message: {
        ...outbound.message,
        errors: [
          {
            code: 131047,
            title: "Re-engagement message",
            message: "Re-engagement message",
            error_data: {
              details:
                "Message failed to send because more than 24 hours have passed.",
            },
          },
        ],
      },
    };
    expect(
      parseKapsoWebhook("whatsapp.message.failed", failedFromMessageErrors)
        .statuses,
    ).toEqual([
      {
        phoneNumberId: "123456789012345",
        waMessageId: "wamid.456",
        status: "failed",
        error:
          "Re-engagement message: Message failed to send because more than 24 hours have passed.",
        errorCode: 131047,
      },
    ]);

    const longDetails = "x".repeat(600);
    const failedFromKapsoStatuses = {
      ...outbound,
      message: {
        ...outbound.message,
        kapso: {
          direction: "outbound",
          status: "failed",
          statuses: [
            { status: "sent", recipient_id: "15551234567" },
            {
              status: "failed",
              recipient_id: "15551234567",
              errors: [
                {
                  code: "131026",
                  message: `  ${longDetails}  `,
                },
              ],
            },
          ],
        },
      },
    };
    const parsedFromStatuses = parseKapsoWebhook(
      "whatsapp.message.failed",
      failedFromKapsoStatuses,
    ).statuses;
    expect(parsedFromStatuses).toEqual([
      {
        phoneNumberId: "123456789012345",
        waMessageId: "wamid.456",
        status: "failed",
        error: "x".repeat(500),
        errorCode: "131026",
      },
    ]);

    // Malformed entries in `errors` or `statuses` are skipped without dropping valid ones,
    // and a richer `message` containing `title` is kept over the shorter `title`.
    const resilientFailed = {
      ...outbound,
      message: {
        ...outbound.message,
        kapso: {
          direction: "outbound",
          status: "failed",
          statuses: [
            "not-an-object",
            {
              status: "failed",
              recipient_id: 12345,
              errors: [
                "bad-entry",
                {
                  code: 132000,
                  title: "Template error",
                  message: "Template error: param mismatch",
                },
              ],
            },
          ],
        },
      },
    };
    expect(
      parseKapsoWebhook("whatsapp.message.failed", resilientFailed).statuses,
    ).toEqual([
      {
        phoneNumberId: "123456789012345",
        waMessageId: "wamid.456",
        status: "failed",
        error: "Template error: param mismatch",
        errorCode: 132000,
      },
    ]);

    const nothing = {
      messages: [],
      outboundEchoes: [],
      statuses: [],
      withoutSender: 0,
      withoutRecipient: 0,
    };
    expect(
      parseKapsoWebhook("whatsapp.conversation.created", outbound),
    ).toEqual(nothing);
    expect(parseKapsoWebhook(RECEIVED, "nonsense")).toEqual(nothing);
    expect(parseKapsoWebhook(RECEIVED, { message: { nope: 1 } })).toEqual(
      nothing,
    );
  });

  it("reads Kapso audio transcripts and inbound image media metadata", () => {
    const audioStr = receivedEvent({
      id: "wamid.aud1",
      type: "audio",
      text: undefined,
      audio: { id: "aud-1", mime_type: "audio/ogg" },
      kapso: {
        direction: "inbound",
        origin: "cloud_api",
        transcript: "Hola, quiero saber precios",
      },
    });
    const audioObj = receivedEvent({
      id: "wamid.aud2",
      type: "audio",
      text: undefined,
      audio: { id: "aud-2" },
      kapso: {
        direction: "inbound",
        origin: "cloud_api",
        transcript: { text: "Busco 2 dormitorios" },
      },
    });
    const image = receivedEvent({
      id: "wamid.img1",
      type: "image",
      text: undefined,
      image: { id: "img-1", mime_type: "image/jpeg", caption: "Este plano" },
      kapso: {
        direction: "inbound",
        origin: "cloud_api",
        media_url: "https://cdn.kapso.ai/img-1.jpg",
        media_data: { content_type: "image/jpeg", filename: "plano.jpg" },
      },
    });
    expect(parseKapsoWebhook(RECEIVED, audioStr).messages[0]).toMatchObject({
      type: "audio",
      body: "Hola, quiero saber precios",
      mediaId: "aud-1",
      mediaMimeType: "audio/ogg",
    });
    expect(parseKapsoWebhook(RECEIVED, audioObj).messages[0]).toMatchObject({
      type: "audio",
      body: "Busco 2 dormitorios",
    });
    expect(parseKapsoWebhook(RECEIVED, image).messages[0]).toMatchObject({
      type: "image",
      body: "Este plano",
      mediaId: "img-1",
      mediaUrl: "https://cdn.kapso.ai/img-1.jpg",
      mediaMimeType: "image/jpeg",
      mediaFileName: "plano.jpg",
    });
  });

  it("formats interactive nfm_reply submissions with readable fields and omits internal/empty keys", () => {
    const flowPayload = receivedEvent({
      id: "wamid.flow.1",
      type: "interactive",
      text: undefined,
      interactive: {
        type: "nfm_reply",
        extra_interactive_field: "ignored",
        nfm_reply: {
          name: "flow",
          body: "Sent",
          extra_nfm_field: 42,
          response_json: JSON.stringify({
            flow_token: "unused-token-123",
            screen_0_Nombre_0: "  Sofía Pérez ",
            screen_0_Correo_electrónico_1: "sofia@example.com",
            screen_0_Presupuesto_total_USD_2: 150000,
            screen_0_época_de_compra_3: "2027",
            opcion_1: "screen_0_valor_crudo_0",
            tipologias: ["1 dormitorio", "2 dormitorios", ""],
            financiacion: true,
            acepta_visita: false,
            cocheras: 0,
            detalles: {
              FLOW_TOKEN: "nested-secret",
              moneda: "USD",
              terraza: true,
            },
            vacio: "   ",
            nulo: null,
            lista_vacia: ["", null],
          }),
        },
      },
    });

    expect(parseKapsoWebhook(RECEIVED, flowPayload).messages[0]).toMatchObject({
      type: "text",
      body: [
        "Formulario de WhatsApp:",
        "- Nombre: Sofía Pérez",
        "- Correo electrónico: sofia@example.com",
        "- Presupuesto total USD: 150000",
        "- Época de compra: 2027",
        "- Opcion 1: screen_0_valor_crudo_0",
        "- Tipologias: 1 dormitorio, 2 dormitorios",
        "- Financiacion: Sí",
        "- Acepta visita: No",
        "- Cocheras: 0",
        "- Detalles: Moneda: USD, Terraza: Sí",
      ].join("\n"),
    });

    const objectJsonPayload = receivedEvent({
      id: "wamid.flow.obj",
      type: "interactive",
      text: undefined,
      interactive: {
        type: "nfm_reply",
        nfm_reply: {
          body: "Sent",
          response_json: {
            flow_token: "tok",
            proyecto: "Altamira Libertad",
          },
        },
      },
    });
    expect(
      parseKapsoWebhook(RECEIVED, objectJsonPayload).messages[0],
    ).toMatchObject({
      type: "text",
      body: "Formulario de WhatsApp:\n- Proyecto: Altamira Libertad",
    });
  });

  it("handles malformed, token-only, missing response_json, and kapso.flow_response fallbacks", () => {
    const malformed = receivedEvent({
      id: "wamid.flow.bad",
      type: "interactive",
      text: undefined,
      interactive: {
        type: "nfm_reply",
        nfm_reply: {
          name: "flow",
          body: "Sent",
          response_json: "{not valid json",
        },
      },
      kapso: {
        direction: "inbound",
        origin: "cloud_api",
        flow_response: { ignored_when_malformed: "yes" },
      },
    });
    expect(parseKapsoWebhook(RECEIVED, malformed).messages[0]).toMatchObject({
      type: "text",
      body: "Sent",
    });

    const nonObjectJson = receivedEvent({
      id: "wamid.flow.array",
      type: "interactive",
      text: undefined,
      interactive: {
        type: "nfm_reply",
        nfm_reply: {
          body: "Enviado",
          response_json: "[1, 2, 3]",
        },
      },
    });
    expect(
      parseKapsoWebhook(RECEIVED, nonObjectJson).messages[0],
    ).toMatchObject({
      type: "text",
      body: "Enviado",
    });

    const tokenOnly = receivedEvent({
      id: "wamid.flow.tokenonly",
      type: "interactive",
      text: undefined,
      interactive: {
        type: "nfm_reply",
        nfm_reply: {
          body: "Sent",
          response_json: JSON.stringify({ flow_token: "only-token" }),
        },
      },
    });
    expect(parseKapsoWebhook(RECEIVED, tokenOnly).messages[0]).toMatchObject({
      type: "text",
      body: "Sent",
    });

    const withoutJson = receivedEvent({
      id: "wamid.flow.nojson",
      type: "interactive",
      text: undefined,
      interactive: {
        type: "nfm_reply",
        nfm_reply: {
          body: "Formulario enviado",
        },
      },
      kapso: {
        direction: "inbound",
        origin: "cloud_api",
        flow_response: ["unexpected-shape"],
      },
    });
    expect(parseKapsoWebhook(RECEIVED, withoutJson).messages[0]).toMatchObject({
      type: "text",
      body: "Formulario enviado",
    });

    const fromKapsoFlowResponse = receivedEvent({
      id: "wamid.flow.kapso",
      type: "interactive",
      text: undefined,
      interactive: {
        type: "nfm_reply",
        nfm_reply: {
          body: "Sent",
        },
      },
      kapso: {
        direction: "inbound",
        origin: "cloud_api",
        flow_response: {
          flow_token: "secret",
          screen_0_Nombre_0: "Lucas",
          presupuesto_USD: "120000",
        },
      },
    });
    expect(
      parseKapsoWebhook(RECEIVED, fromKapsoFlowResponse).messages[0],
    ).toMatchObject({
      type: "text",
      body: [
        "Formulario de WhatsApp:",
        "- Nombre: Lucas",
        "- Presupuesto USD: 120000",
      ].join("\n"),
    });
  });

  it("appends Click-to-WhatsApp referral context to text and nfm_reply messages, but never to audio or image", () => {
    const headlineOnly = receivedEvent({
      id: "wamid.ref.1",
      text: { body: "Hola, quiero info" },
      referral: {
        source_type: "ad",
        source_id: "123456",
        source_url: "https://fb.me/ad",
        headline: "Altamira Libertad",
        ctwa_clid: "abc",
      },
    });
    expect(parseKapsoWebhook(RECEIVED, headlineOnly).messages[0]).toMatchObject(
      {
        type: "text",
        body: "Hola, quiero info\n\n[Anuncio: Altamira Libertad]",
      },
    );

    const longBody = "A".repeat(250);
    const headlineAndBody = receivedEvent({
      id: "wamid.ref.2",
      text: { body: "Buenos días" },
      referral: {
        source_type: "ad",
        headline: "  Altamira\n  Libertad  ",
        body: `  ${longBody}  `,
      },
    });
    const parsedHeadlineAndBody = parseKapsoWebhook(RECEIVED, headlineAndBody)
      .messages[0]!;
    expect(parsedHeadlineAndBody.body).toBe(
      `Buenos días\n\n[Anuncio: Altamira Libertad - ${"A".repeat(239)}…]`,
    );

    const duplicateHeadlineBody = receivedEvent({
      id: "wamid.ref.3",
      text: { body: "Info" },
      referral: {
        source_type: "ad",
        headline: "Altamira Libertad",
        body: "altamira   libertad",
      },
    });
    expect(
      parseKapsoWebhook(RECEIVED, duplicateHeadlineBody).messages[0]?.body,
    ).toBe("Info\n\n[Anuncio: Altamira Libertad]");

    const postReferral = receivedEvent({
      id: "wamid.ref.4",
      text: { body: "Hola" },
      referral: {
        source_type: "post",
        headline: "Avance de obra",
        body: "Torre Pocitos",
      },
    });
    expect(parseKapsoWebhook(RECEIVED, postReferral).messages[0]?.body).toBe(
      "Hola\n\n[Publicación: Avance de obra - Torre Pocitos]",
    );

    const nfmWithReferral = receivedEvent({
      id: "wamid.ref.5",
      type: "interactive",
      text: undefined,
      interactive: {
        type: "nfm_reply",
        nfm_reply: {
          body: "Sent",
          response_json: JSON.stringify({
            flow_token: "unused",
            screen_0_Nombre_0: "Ana",
          }),
        },
      },
      referral: {
        source_type: "ad",
        headline: "Altamira Libertad",
      },
    });
    expect(parseKapsoWebhook(RECEIVED, nfmWithReferral).messages[0]).toEqual(
      expect.objectContaining({
        type: "text",
        body: "Formulario de WhatsApp:\n- Nombre: Ana\n\n[Anuncio: Altamira Libertad]",
      }),
    );

    const audioWithReferral = receivedEvent({
      id: "wamid.ref.audio",
      type: "audio",
      text: undefined,
      audio: { id: "aud-ref" },
      referral: {
        source_type: "ad",
        headline: "Altamira Libertad",
      },
    });
    expect(
      parseKapsoWebhook(RECEIVED, audioWithReferral).messages[0],
    ).toMatchObject({
      type: "audio",
      body: "",
    });

    const imageWithReferral = receivedEvent({
      id: "wamid.ref.image",
      type: "image",
      text: undefined,
      image: { id: "img-ref", caption: "Consulta" },
      referral: {
        source_type: "ad",
        headline: "Altamira Libertad",
      },
    });
    expect(
      parseKapsoWebhook(RECEIVED, imageWithReferral).messages[0],
    ).toMatchObject({
      type: "image",
      body: "Consulta",
    });

    const malformedReferral = receivedEvent({
      id: "wamid.ref.bad",
      text: { body: "Hola igual" },
      referral: "unexpected-shape",
    });
    expect(
      parseKapsoWebhook(RECEIVED, malformedReferral).messages[0],
    ).toMatchObject({
      type: "text",
      body: "Hola igual",
    });
  });

  it("classifies Meta error 131060 unsupported messages as unavailable and keeps other unsupported errors as unsupported", () => {
    const unavailable = receivedEvent({
      id: "wamid.unavail",
      type: "unsupported",
      text: undefined,
      errors: [
        {
          code: 131060,
          title: "This message is unavailable.",
          message: "This message is unavailable.",
        },
      ],
    });
    const unavailableViaKapsoContent = receivedEvent({
      id: "wamid.unavail-kapso",
      type: "unsupported",
      text: undefined,
      kapso: {
        direction: "inbound",
        origin: "cloud_api",
        content:
          "[Unsupported message - Error 131060]: This message is unavailable.",
      },
    });
    const unsupported = receivedEvent({
      id: "wamid.unsupp",
      type: "unsupported",
      text: undefined,
      errors: [
        {
          code: 131051,
          title: "Unsupported message type",
        },
      ],
    });

    expect(parseKapsoWebhook(RECEIVED, unavailable).messages[0]).toMatchObject({
      waMessageId: "wamid.unavail",
      type: "unavailable",
      body: "",
    });
    expect(
      parseKapsoWebhook(RECEIVED, unavailableViaKapsoContent).messages[0],
    ).toMatchObject({
      waMessageId: "wamid.unavail-kapso",
      type: "unavailable",
      body: "",
    });
    expect(parseKapsoWebhook(RECEIVED, unsupported).messages[0]).toMatchObject({
      waMessageId: "wamid.unsupp",
      type: "unsupported",
      body: "",
    });
  });

  it("never drops a message because its errors field is null or malformed", () => {
    const textWithNullErrors = receivedEvent({ errors: null });
    const unavailableWithNullFields = receivedEvent({
      id: "wamid.unavail-nulls",
      type: "unsupported",
      text: undefined,
      errors: [{ code: 131060, title: null, message: null }, null],
    });
    const unsupportedWithNullCode = receivedEvent({
      id: "wamid.unsupp-null",
      type: "unsupported",
      text: undefined,
      errors: [{ code: null }],
    });
    const textWithGarbageErrors = receivedEvent({ errors: "oops" });

    expect(
      parseKapsoWebhook(RECEIVED, textWithNullErrors).messages[0],
    ).toMatchObject({ type: "text" });
    expect(
      parseKapsoWebhook(RECEIVED, unavailableWithNullFields).messages[0],
    ).toMatchObject({
      waMessageId: "wamid.unavail-nulls",
      type: "unavailable",
    });
    expect(
      parseKapsoWebhook(RECEIVED, unsupportedWithNullCode).messages[0],
    ).toMatchObject({ waMessageId: "wamid.unsupp-null", type: "unsupported" });
    expect(
      parseKapsoWebhook(RECEIVED, textWithGarbageErrors).messages[0],
    ).toMatchObject({ type: "text" });
  });
});

describe("parseKapsoWebhook: WhatsApp Business App echoes", () => {
  const SENT = "whatsapp.message.sent";
  const BUSINESS_NUMBER = "59829001234";

  /** What Kapso sends when someone writes to a lead from the Business App on the same number. */
  const appEvent = (
    message: Record<string, unknown> = {},
    conversation: Record<string, unknown> = {},
  ) => ({
    message: {
      id: "wamid.app.1",
      timestamp: "1730092900",
      type: "text",
      from: BUSINESS_NUMBER,
      to: "16315551181",
      text: { body: " Hola, soy Vicky " },
      kapso: {
        direction: "outbound",
        status: "sent",
        origin: "business_app",
        has_media: false,
        content: "Hola, soy Vicky",
      },
      ...message,
    },
    conversation: {
      id: "conv_123",
      contact_name: "John Doe",
      phone_number: "16315551181",
      phone_number_id: "123456789012345",
      ...conversation,
    },
    phone_number_id: "123456789012345",
  });

  it("reads a message.sent from the Business App as the company's message to the lead, not a receipt", () => {
    expect(parseKapsoWebhook(SENT, appEvent())).toEqual({
      messages: [],
      outboundEchoes: [
        {
          phoneNumberId: "123456789012345",
          waMessageId: "wamid.app.1",
          to: "16315551181",
          profileName: "John Doe",
          type: "text",
          body: "Hola, soy Vicky",
          sentAt: new Date(1730092900 * 1000),
        },
      ],
      statuses: [],
      withoutSender: 0,
      withoutRecipient: 0,
    });
  });

  it("reads the same echo when Kapso delivers it as an outbound message.received", () => {
    expect(parseKapsoWebhook(RECEIVED, appEvent())).toMatchObject({
      messages: [],
      outboundEchoes: [{ waMessageId: "wamid.app.1", to: "16315551181" }],
      statuses: [],
    });
  });

  it("finds the lead from the recipient fields, never from `from` (the business number)", () => {
    const onlyConversationPhone = appEvent({ to: undefined });
    expect(
      parseKapsoWebhook(SENT, onlyConversationPhone).outboundEchoes[0]?.to,
    ).toBe("16315551181");

    const onlyStatusRecipient = appEvent(
      {
        to: undefined,
        kapso: {
          direction: "outbound",
          origin: "business_app",
          statuses: [{ recipient_id: "+1 631 555 1181" }],
        },
      },
      { phone_number: undefined },
    );
    expect(
      parseKapsoWebhook(SENT, onlyStatusRecipient).outboundEchoes[0]?.to,
    ).toBe("16315551181");

    const bsuidOnly = appEvent(
      { to: undefined, to_user_id: "CO.1602439504987482" },
      { phone_number: undefined, username: "@n.c__17" },
    );
    expect(parseKapsoWebhook(SENT, bsuidOnly).outboundEchoes).toMatchObject([
      { to: null, bsuid: "CO.1602439504987482", username: "n.c__17" },
    ]);

    const conversationBsuid = appEvent(
      { to: undefined },
      {
        phone_number: undefined,
        business_scoped_user_id: "US.13491208655302741918",
      },
    );
    expect(
      parseKapsoWebhook(SENT, conversationBsuid).outboundEchoes[0],
    ).toMatchObject({ to: null, bsuid: "US.13491208655302741918" });

    const noRecipient = appEvent(
      { to: undefined },
      { phone_number: undefined },
    );
    expect(parseKapsoWebhook(SENT, noRecipient)).toMatchObject({
      outboundEchoes: [],
      statuses: [],
      withoutRecipient: 1,
    });
  });

  it("falls back to Kapso's content for text and keeps media metadata", () => {
    const contentOnly = appEvent({ text: undefined });
    expect(parseKapsoWebhook(SENT, contentOnly).outboundEchoes[0]?.body).toBe(
      "Hola, soy Vicky",
    );

    const image = appEvent({
      type: "image",
      text: undefined,
      image: { id: "img-9", mime_type: "image/jpeg", caption: "El plano" },
      kapso: {
        direction: "outbound",
        origin: "business_app",
        media_url: "https://cdn.kapso.ai/img-9.jpg",
      },
    });
    expect(parseKapsoWebhook(SENT, image).outboundEchoes[0]).toMatchObject({
      type: "image",
      body: "El plano",
      mediaId: "img-9",
      mediaUrl: "https://cdn.kapso.ai/img-9.jpg",
      mediaMimeType: "image/jpeg",
    });

    const document = appEvent({
      type: "document",
      text: undefined,
      document: {
        id: "doc-9",
        mime_type: "application/pdf",
        filename: "Precios.pdf",
      },
      kapso: { direction: "outbound", origin: "business_app" },
    });
    expect(parseKapsoWebhook(SENT, document).outboundEchoes[0]).toMatchObject({
      type: "document",
      body: "",
      mediaId: "doc-9",
      mediaMimeType: "application/pdf",
      mediaFileName: "Precios.pdf",
    });
  });

  it("keeps every other message.sent a receipt, and ignores other apps' outbound messages", () => {
    for (const origin of ["cloud_api", undefined]) {
      expect(
        parseKapsoWebhook(
          SENT,
          appEvent({ kapso: { direction: "outbound", origin } }),
        ),
      ).toMatchObject({
        outboundEchoes: [],
        statuses: [
          {
            phoneNumberId: "123456789012345",
            waMessageId: "wamid.app.1",
            status: "sent",
          },
        ],
      });
    }
    // Delivery receipts for Business App messages stay receipts.
    expect(
      parseKapsoWebhook("whatsapp.message.read", appEvent()),
    ).toMatchObject({ outboundEchoes: [], statuses: [{ status: "read" }] });

    for (const origin of ["cloud_api", "other_app", "history_sync"]) {
      expect(
        parseKapsoWebhook(
          RECEIVED,
          appEvent({ kapso: { direction: "outbound", origin } }),
        ),
      ).toMatchObject({ messages: [], outboundEchoes: [], statuses: [] });
    }
  });

  it("skips passive echoes and types that are not conversation messages", () => {
    const skipped = [
      appEvent({
        kapso: { direction: "outbound", origin: "business_app", passive: true },
      }),
      appEvent({ type: "reaction", reaction: { emoji: "👍" } }),
      appEvent({ type: "system", text: undefined }),
    ];
    for (const event of skipped)
      expect(parseKapsoWebhook(SENT, event)).toMatchObject({
        outboundEchoes: [],
        statuses: [],
        withoutRecipient: 0,
      });
  });
});

describe("Kapso webhook signature", () => {
  it("is the hex HMAC-SHA256 of the raw body, with no prefix", () => {
    // echo -n '{"a":1}' | openssl dgst -sha256 -hmac secret
    expect(signKapsoWebhook('{"a":1}', "secret")).toBe(
      "aa9e2e3575f5d7098b6caccd790888c36d5fdb63342a73bada2d6a51747a8494",
    );
  });

  it("accepts the right signature and rejects anything else", () => {
    const body = Buffer.from('{"message":{"id":"wamid.1"}}');
    const header = signKapsoWebhook(body, "secret");
    expect(isValidKapsoSignature(body, header, "secret")).toBe(true);
    expect(isValidKapsoSignature(body, header, "other")).toBe(false);
    expect(
      isValidKapsoSignature(
        Buffer.from('{"message":{"id":"wamid.2"}}'),
        header,
        "secret",
      ),
    ).toBe(false);
    expect(isValidKapsoSignature(body, undefined, "secret")).toBe(false);
    expect(isValidKapsoSignature(body, "", "secret")).toBe(false);
    expect(isValidKapsoSignature(body, "short", "secret")).toBe(false);
    expect(isValidKapsoSignature(body, `sha256=${header}`, "secret")).toBe(
      false,
    );
  });
});

function mockFetch(
  respond: (url: string, init: RequestInit) => Response = () =>
    Response.json({
      messaging_product: "whatsapp",
      contacts: [{ input: "59899111222", wa_id: "59899111222" }],
      messages: [{ id: "wamid.out" }],
    }),
) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) =>
    respond(String(url), init ?? {}),
  );
}

const callOf = (fetchImpl: ReturnType<typeof mockFetch>, index = 0) => {
  const [url, init] = fetchImpl.mock.calls[index] as [string, RequestInit];
  return {
    url,
    method: init.method,
    headers: init.headers as Record<string, string>,
    body: JSON.parse(String(init.body)) as Record<string, unknown>,
  };
};

describe("Kapso channel", () => {
  const channelWith = (fetchImpl: ReturnType<typeof mockFetch>) =>
    createKapsoChannel({
      apiKey: "kapso-key",
      phoneNumberId: "647015955153740",
      fetchImpl,
    });

  it("sends text to Kapso's WhatsApp API with the project key", async () => {
    const fetchImpl = mockFetch();
    await expect(
      channelWith(fetchImpl).sendText({ to: "59899111222", body: "Hola" }),
    ).resolves.toEqual({ waMessageId: "wamid.out" });
    expect(callOf(fetchImpl)).toEqual({
      url: "https://api.kapso.ai/meta/whatsapp/v24.0/647015955153740/messages",
      method: "POST",
      headers: {
        "X-API-Key": "kapso-key",
        "Content-Type": "application/json",
      },
      body: {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: "59899111222",
        type: "text",
        text: { preview_url: false, body: "Hola" },
      },
    });
  });

  it("sends the welcome template by name and language", async () => {
    const fetchImpl = mockFetch();
    await channelWith(fetchImpl).sendTemplate({
      to: "59899111222",
      name: "bienvenida_formulario",
      language: "es",
    });
    expect(callOf(fetchImpl).body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "59899111222",
      type: "template",
      template: { name: "bienvenida_formulario", language: { code: "es" } },
    });
  });

  it("sends positional body parameters as Meta's body component", async () => {
    const fetchImpl = mockFetch();
    await channelWith(fetchImpl).sendTemplate({
      to: "59899111222",
      name: "recordatorio_cita",
      language: "es",
      bodyParameters: [{ text: "Ana" }, { text: "martes a las 10:00" }],
    });
    expect(callOf(fetchImpl).body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "59899111222",
      type: "template",
      template: {
        name: "recordatorio_cita",
        language: { code: "es" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", text: "Ana" },
              { type: "text", text: "martes a las 10:00" },
            ],
          },
        ],
      },
    });
  });

  it("names each parameter for templates with named variables", async () => {
    const fetchImpl = mockFetch();
    await channelWith(fetchImpl).sendTemplate({
      recipient: "CO.1602439504987482",
      name: "saludo",
      language: "es_AR",
      bodyParameters: [{ text: "Ana", parameterName: "first_name" }],
    });
    expect(callOf(fetchImpl).body).toMatchObject({
      recipient: "CO.1602439504987482",
      template: {
        name: "saludo",
        language: { code: "es_AR" },
        components: [
          {
            type: "body",
            parameters: [
              { type: "text", parameter_name: "first_name", text: "Ana" },
            ],
          },
        ],
      },
    });
  });

  it("leaves components out when the parameter list is empty", async () => {
    const fetchImpl = mockFetch();
    await channelWith(fetchImpl).sendTemplate({
      to: "59899111222",
      name: "retomar_conversacion",
      language: "es",
      bodyParameters: [],
    });
    expect(callOf(fetchImpl).body.template).toEqual({
      name: "retomar_conversacion",
      language: { code: "es" },
    });
  });

  it("marks as read with the typing indicator and never fails a turn for it", async () => {
    const fetchImpl = mockFetch(() => Response.json({}, { status: 500 }));
    await expect(
      channelWith(fetchImpl).markReadWithTyping("wamid.in"),
    ).resolves.toBeUndefined();
    expect(callOf(fetchImpl).body).toEqual({
      messaging_product: "whatsapp",
      status: "read",
      message_id: "wamid.in",
      typing_indicator: { type: "text" },
    });
  });

  it("raises Meta-style errors with their code", async () => {
    const fetchImpl = mockFetch(() =>
      Response.json(
        {
          error: {
            message:
              "Cannot send non-template messages outside the 24-hour window.",
            type: "MessageError",
            code: 131047,
          },
        },
        { status: 422 },
      ),
    );
    const error = await channelWith(fetchImpl)
      .sendText({ to: "1", body: "x" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ChannelError);
    expect(error).toMatchObject({
      message: "Cannot send non-template messages outside the 24-hour window.",
      code: 131047,
      status: 422,
    });
  });

  it("preserves Meta error_data.details and error_user_msg on media and message errors", async () => {
    const mediaFetch = mockFetch(() =>
      Response.json(
        {
          error: {
            message: "(#100) Invalid parameter",
            type: "OAuthException",
            code: 100,
            error_data: {
              messaging_product: "whatsapp",
              details:
                "Media file size too big. Max file size we currently support: 5242880 bytes",
            },
          },
        },
        { status: 400 },
      ),
    );
    const mediaError = await channelWith(mediaFetch)
      .sendMedia({
        to: "59899111222",
        kind: "image",
        data: Buffer.from([0xff, 0xd8, 0xff]),
        mimeType: "image/jpeg",
        fileName: "Patio.jpg",
      })
      .catch((e: unknown) => e);
    expect(mediaError).toBeInstanceOf(ChannelError);
    expect(mediaError).toMatchObject({
      message:
        "(#100) Invalid parameter: Media file size too big. Max file size we currently support: 5242880 bytes",
      code: 100,
      status: 400,
    });

    const userMsgFetch = mockFetch(() =>
      Response.json(
        {
          error: {
            message: "(#131009) Parameter value is not valid",
            code: 131009,
            error_user_msg: "Unsupported image format",
          },
        },
        { status: 400 },
      ),
    );
    const userMsgError = await channelWith(userMsgFetch)
      .sendText({ to: "59899111222", body: "Hola" })
      .catch((e: unknown) => e);
    expect(userMsgError).toMatchObject({
      message:
        "(#131009) Parameter value is not valid: Unsupported image format",
      code: 131009,
      status: 400,
    });

    const malformedFetch = mockFetch(() =>
      Response.json(
        {
          error: {
            message: 12345,
            code: 100,
            error_data: { details: { nested: true } },
            error_user_msg: ["not a string"],
          },
        },
        { status: 400 },
      ),
    );
    const malformedError = await channelWith(malformedFetch)
      .sendText({ to: "59899111222", body: "Hola" })
      .catch((e: unknown) => e);
    expect(malformedError).toBeInstanceOf(ChannelError);
    expect(malformedError).toMatchObject({
      message: "Kapso returned 400",
      code: 100,
      status: 400,
    });

    const emptyMessageFetch = mockFetch(() =>
      Response.json(
        {
          error: {
            message: "   ",
            code: 100,
            error_data: { details: "Media file size too big" },
          },
        },
        { status: 400 },
      ),
    );
    const emptyMessageError = await channelWith(emptyMessageFetch)
      .sendText({ to: "59899111222", body: "Hola" })
      .catch((e: unknown) => e);
    expect(emptyMessageError).toBeInstanceOf(ChannelError);
    expect(emptyMessageError).toMatchObject({
      message: "Kapso returned 400: Media file size too big",
      code: 100,
      status: 400,
    });
  });

  it("raises Kapso's own errors (plain string and string code)", async () => {
    const fetchImpl = mockFetch(() =>
      Response.json(
        {
          error:
            "Your Kapso balance doesn't cover Meta's fee for this message.",
          code: "insufficient_credits",
        },
        { status: 402 },
      ),
    );
    const error = await channelWith(fetchImpl)
      .sendTemplate({ to: "1", name: "bienvenida", language: "es" })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({
      message: "Your Kapso balance doesn't cover Meta's fee for this message.",
      code: "insufficient_credits",
      status: 402,
    });
  });

  it("fails when Kapso accepts but returns no message id", async () => {
    const fetchImpl = mockFetch(() => Response.json({ messages: [] }));
    await expect(
      channelWith(fetchImpl).sendText({ to: "1", body: "x" }),
    ).rejects.toThrow("no message id");
  });

  it("uploads and sends image and document media via Kapso", async () => {
    const fetchImpl = mockFetch((url) =>
      url.endsWith("/media")
        ? Response.json({ id: "media-999" })
        : Response.json({ messages: [{ id: "wamid.media-1" }] }),
    );
    const result = await channelWith(fetchImpl).sendMedia({
      to: "59899111222",
      kind: "document",
      data: Buffer.from("%PDF-1.4"),
      mimeType: "application/pdf",
      fileName: "brochure.pdf",
      caption: "Aquí tienes el brochure",
    });
    expect(result).toEqual({ waMessageId: "wamid.media-1" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(String(fetchImpl.mock.calls[0]![0])).toBe(
      "https://api.kapso.ai/meta/whatsapp/v24.0/647015955153740/media",
    );
    expect(callOf(fetchImpl, 1).body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "59899111222",
      type: "document",
      document: {
        id: "media-999",
        filename: "brochure.pdf",
        caption: "Aquí tienes el brochure",
      },
    });
  });

  it("uses recipient instead of to when targeting a BSUID", async () => {
    const fetchImpl = mockFetch((url) =>
      url.endsWith("/media")
        ? Response.json({ id: "media-bsuid" })
        : Response.json({ messages: [{ id: "wamid.bsuid.out" }] }),
    );
    const channel = channelWith(fetchImpl);

    await channel.sendText({
      recipient: "CO.1602439504987482",
      body: "Hola",
    });
    expect(callOf(fetchImpl, 0).body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      recipient: "CO.1602439504987482",
      type: "text",
      text: { preview_url: false, body: "Hola" },
    });

    await channel.sendTemplate({
      recipient: "CO.1602439504987482",
      name: "bienvenida",
      language: "es",
    });
    expect(callOf(fetchImpl, 1).body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      recipient: "CO.1602439504987482",
      type: "template",
      template: { name: "bienvenida", language: { code: "es" } },
    });

    await channel.sendMedia({
      recipient: "CO.1602439504987482",
      kind: "image",
      data: Buffer.from([1, 2, 3]),
      mimeType: "image/jpeg",
      fileName: "foto.jpg",
    });
    expect(callOf(fetchImpl, 3).body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      recipient: "CO.1602439504987482",
      type: "image",
      image: { id: "media-bsuid" },
    });

    expect(() => whatsappRecipientFor({ waId: null, bsuid: null })).toThrow(
      ChannelError,
    );
  });

  it("blocks SSRF hosts, prevents X-API-Key exfiltration, and caps streaming downloads (Critical #3)", async () => {
    const base = "https://api.kapso.ai";
    expect(
      parseAllowedMediaUrl("http://169.254.169.254/latest/meta-data", base),
    ).toBeNull();
    expect(
      parseAllowedMediaUrl("http://127.0.0.1:3001/health", base),
    ).toBeNull();
    expect(
      parseAllowedMediaUrl("https://evil-kapso.ai/img.png", base),
    ).toBeNull();
    expect(
      parseAllowedMediaUrl("https://kapso.ai@evil.com/img.png", base),
    ).toBeNull();
    expect(
      parseAllowedMediaUrl("https://api.kapso.ai.evil.com/img.png", base),
    ).toBeNull();
    expect(
      parseAllowedMediaUrl("http://cdn.kapso.ai/img.png", base),
    ).toBeNull();

    expect(
      parseAllowedMediaUrl("https://api.kapso.ai/meta/v24.0/media/1", base),
    ).toEqual({
      url: "https://api.kapso.ai/meta/v24.0/media/1",
      sendApiKey: true,
    });
    expect(parseAllowedMediaUrl("https://cdn.kapso.ai/img.png", base)).toEqual({
      url: "https://cdn.kapso.ai/img.png",
      sendApiKey: false,
    });

    // Does not send X-API-Key to CDN subdomain and aborts oversized chunked streams.
    const cdnFetch = mockFetch(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(60));
              controller.enqueue(new Uint8Array(60));
              controller.close();
            },
          }),
          { status: 200, headers: { "content-type": "image/png" } },
        ),
    );
    const tooBig = await downloadKapsoMedia({
      apiKey: "secret-key",
      mediaUrl: "https://cdn.kapso.ai/big.png",
      maxBytes: 100,
      fetchImpl: cdnFetch,
    });
    expect(tooBig).toBeNull();
    expect(cdnFetch.mock.calls[0]![1]?.headers).toBeUndefined();
    expect(cdnFetch.mock.calls[0]![1]?.redirect).toBe("manual");
  });

  it("follows validated redirects for Kapso ActiveStorage media while stripping X-API-Key and blocking SSRF hops", async () => {
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    const redirectFetch = mockFetch((url) => {
      if (
        url.startsWith(
          "https://app.kapso.ai/rails/active_storage/blobs/redirect/",
        )
      ) {
        return new Response(null, {
          status: 302,
          headers: {
            location:
              "https://kapso-ai-prod.acct.r2.cloudflarestorage.com/blob-123?X-Amz-Signature=abc",
          },
        });
      }
      if (
        url.startsWith(
          "https://kapso-ai-prod.acct.r2.cloudflarestorage.com/blob-123",
        )
      ) {
        return new Response(jpegBytes, {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const downloaded = await downloadKapsoMedia({
      apiKey: "secret-key",
      mediaUrl:
        "https://app.kapso.ai/rails/active_storage/blobs/redirect/signed-id/photo.jpeg",
      fetchImpl: redirectFetch,
    });
    expect(downloaded).toEqual({ data: jpegBytes, mimeType: "image/jpeg" });
    expect(redirectFetch).toHaveBeenCalledTimes(2);
    expect(redirectFetch.mock.calls[0]![1]?.headers).toBeUndefined();
    expect(redirectFetch.mock.calls[1]![1]?.headers).toBeUndefined();

    const apiToCdnFetch = mockFetch((url) => {
      if (url === "https://api.kapso.ai/meta/v24.0/media/1") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://cdn.kapso.ai/blob.png" },
        });
      }
      return new Response(jpegBytes, {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    });
    const fromApi = await downloadKapsoMedia({
      apiKey: "secret-key",
      mediaUrl: "https://api.kapso.ai/meta/v24.0/media/1",
      fetchImpl: apiToCdnFetch,
    });
    expect(fromApi).toEqual({ data: jpegBytes, mimeType: "image/jpeg" });
    expect(apiToCdnFetch.mock.calls[0]![1]?.headers).toEqual({
      "X-API-Key": "secret-key",
    });
    expect(apiToCdnFetch.mock.calls[1]![1]?.headers).toBeUndefined();

    const ssrfRedirectFetch = mockFetch(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data" },
        }),
    );
    await expect(
      downloadKapsoMedia({
        apiKey: "secret-key",
        mediaUrl: "https://app.kapso.ai/rails/active_storage/blobs/redirect/x",
        fetchImpl: ssrfRedirectFetch,
      }),
    ).resolves.toBeNull();
    expect(ssrfRedirectFetch).toHaveBeenCalledTimes(1);

    const loopFetch = mockFetch(
      () =>
        new Response(null, {
          status: 302,
          headers: {
            location:
              "https://app.kapso.ai/rails/active_storage/blobs/redirect/loop",
          },
        }),
    );
    await expect(
      downloadKapsoMedia({
        apiKey: "secret-key",
        mediaUrl:
          "https://app.kapso.ai/rails/active_storage/blobs/redirect/loop",
        fetchImpl: loopFetch,
      }),
    ).resolves.toBeNull();
    expect(loopFetch).toHaveBeenCalledTimes(4);
  });

  it("retries transient HTTP 5xx and Meta #131000 errors on sendText, sendTemplate, and sendMedia", async () => {
    vi.useFakeTimers();
    try {
      const meta500 = () =>
        Response.json(
          {
            error: {
              message: "(#131000) Something went wrong",
              type: "OAuthException",
              code: 131000,
            },
          },
          { status: 500 },
        );

      // sendText recovers on the 3rd attempt (after two HTTP 500 #131000 responses).
      let textCalls = 0;
      const textFetch = mockFetch(() => {
        textCalls += 1;
        if (textCalls <= 2) return meta500();
        return Response.json({ messages: [{ id: "wamid.recovered" }] });
      });
      const textPromise = channelWith(textFetch).sendText({
        to: "59899479974",
        body: "Seguimiento",
      });
      await Promise.all([
        expect(textPromise).resolves.toEqual({
          waMessageId: "wamid.recovered",
        }),
        vi.runAllTimersAsync(),
      ]);
      expect(textFetch).toHaveBeenCalledTimes(3);

      // sendTemplate recovers after a transient 503.
      let tplCalls = 0;
      const tplFetch = mockFetch(() => {
        tplCalls += 1;
        if (tplCalls === 1) {
          return Response.json(
            { error: { message: "Service unavailable" } },
            { status: 503 },
          );
        }
        return Response.json({ messages: [{ id: "wamid.tpl.ok" }] });
      });
      const tplPromise = channelWith(tplFetch).sendTemplate({
        to: "59899479974",
        name: "bienvenida",
        language: "es",
      });
      await Promise.all([
        expect(tplPromise).resolves.toEqual({
          waMessageId: "wamid.tpl.ok",
        }),
        vi.runAllTimersAsync(),
      ]);
      expect(tplFetch).toHaveBeenCalledTimes(2);

      // sendMedia retries /media 500 and retries /messages 500 without re-uploading /media.
      let mediaUploads = 0;
      let mediaSends = 0;
      const mediaFetch = mockFetch((input) => {
        const url = String(input);
        if (url.endsWith("/media")) {
          mediaUploads += 1;
          if (mediaUploads === 1) return meta500();
          return Response.json({ id: "media-id-1" });
        }
        mediaSends += 1;
        if (mediaSends === 1) return meta500();
        return Response.json({ messages: [{ id: "wamid.media.ok" }] });
      });
      const mediaPromise = channelWith(mediaFetch).sendMedia({
        to: "59899479974",
        kind: "document",
        data: Buffer.from("pdf-bytes"),
        mimeType: "application/pdf",
        fileName: "Brochure.pdf",
      });
      await Promise.all([
        expect(mediaPromise).resolves.toEqual({
          waMessageId: "wamid.media.ok",
        }),
        vi.runAllTimersAsync(),
      ]);
      expect(mediaUploads).toBe(2);
      expect(mediaSends).toBe(2);

      // Meta #131000 retries even when returned with a non-5xx HTTP status.
      let codeOnlyCalls = 0;
      const codeOnlyFetch = mockFetch(() => {
        codeOnlyCalls += 1;
        if (codeOnlyCalls === 1) {
          return Response.json(
            {
              error: {
                message: "(#131000) Something went wrong",
                code: 131000,
              },
            },
            { status: 400 },
          );
        }
        return Response.json({ messages: [{ id: "wamid.code131000.ok" }] });
      });
      const codeOnlyPromise = channelWith(codeOnlyFetch).sendText({
        to: "59899479974",
        body: "Hola",
      });
      await Promise.all([
        expect(codeOnlyPromise).resolves.toEqual({
          waMessageId: "wamid.code131000.ok",
        }),
        vi.runAllTimersAsync(),
      ]);
      expect(codeOnlyFetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("caps transient retries and does not retry 4xx errors, 504 gateway timeouts, network rejections, or markReadWithTyping", async () => {
    vi.useFakeTimers();
    try {
      const always500 = mockFetch(() =>
        Response.json(
          {
            error: { message: "(#131000) Something went wrong", code: 131000 },
          },
          { status: 500 },
        ),
      );
      const exhaustedPromise = channelWith(always500)
        .sendText({ to: "59899479974", body: "Hola" })
        .catch((e: unknown) => e);
      await vi.runAllTimersAsync();
      const exhausted = await exhaustedPromise;
      expect(exhausted).toBeInstanceOf(ChannelError);
      expect(exhausted).toMatchObject({
        message: "(#131000) Something went wrong",
        code: 131000,
        status: 500,
      });
      expect(always500).toHaveBeenCalledTimes(3);

      const clientErrorFetch = mockFetch(() =>
        Response.json(
          { error: { message: "(#100) Invalid parameter", code: 100 } },
          { status: 400 },
        ),
      );
      await expect(
        channelWith(clientErrorFetch).sendText({
          to: "59899479974",
          body: "Hola",
        }),
      ).rejects.toBeInstanceOf(ChannelError);
      expect(clientErrorFetch).toHaveBeenCalledTimes(1);

      const timeoutFetch = vi.fn<typeof fetch>(async () => {
        throw new DOMException(
          "The operation was aborted due to timeout",
          "TimeoutError",
        );
      });
      await expect(
        channelWith(timeoutFetch).sendText({
          to: "59899479974",
          body: "Hola",
        }),
      ).rejects.toThrow(/timeout/i);
      expect(timeoutFetch).toHaveBeenCalledTimes(1);

      const gatewayTimeoutFetch = mockFetch(() =>
        Response.json(
          { error: { message: "Gateway timeout" } },
          { status: 504 },
        ),
      );
      await expect(
        channelWith(gatewayTimeoutFetch).sendText({
          to: "59899479974",
          body: "Hola",
        }),
      ).rejects.toBeInstanceOf(ChannelError);
      expect(gatewayTimeoutFetch).toHaveBeenCalledTimes(1);

      const typing500 = mockFetch(() => Response.json({}, { status: 500 }));
      await expect(
        channelWith(typing500).markReadWithTyping("wamid.in"),
      ).resolves.toBeUndefined();
      expect(typing500).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Kapso connection check", () => {
  const WEBHOOK_PATH = "/webhooks/kapso/altamira";
  const healthy = {
    status: "healthy",
    timestamp: "2026-10-16T12:00:00Z",
    checks: {
      phone_number_access: {
        passed: true,
        details: {
          verified_name: "Altamira",
          display_phone_number: "+598 99 000 000",
        },
      },
      phone_number_connection: {
        passed: true,
        details: { status: "CONNECTED" },
      },
    },
  };
  const webhook = (overrides: Record<string, unknown> = {}) => ({
    id: "9e8d7c6b-5a4f-3e2d-1c0b-9a8f7e6d5c4b",
    url: `https://api.leadscope.test${WEBHOOK_PATH}`,
    kind: "kapso",
    events: [
      "whatsapp.message.received",
      "whatsapp.message.sent",
      "whatsapp.message.delivered",
      "whatsapp.message.read",
      "whatsapp.message.failed",
    ],
    active: true,
    secret_key: "hook-secret",
    payload_version: "v2",
    ...overrides,
  });
  const fetchWith = (
    hooks: unknown[],
    health: unknown = healthy,
    status = 200,
  ) =>
    mockFetch((url) =>
      url.includes("/health")
        ? Response.json(health, { status })
        : Response.json({ data: hooks }, { status }),
    );
  const run = (
    fetchImpl: ReturnType<typeof mockFetch>,
    secret = "hook-secret",
  ) =>
    checkKapsoConnection(
      { apiKey: "kapso-key", fetchImpl },
      {
        phoneNumberId: "647015955153740",
        webhookPath: WEBHOOK_PATH,
        webhookSecret: secret,
      },
    );

  it("calls Kapso's health and webhook-list endpoints with the project key", async () => {
    const fetchImpl = fetchWith([webhook()]);
    const checks = await run(fetchImpl);
    const urls = fetchImpl.mock.calls.map(([url]) => String(url)).sort();
    expect(urls).toEqual([
      "https://api.kapso.ai/platform/v1/whatsapp/phone_numbers/647015955153740/health",
      `https://api.kapso.ai/platform/v1/whatsapp/phone_numbers/647015955153740/webhooks?url_contains=${encodeURIComponent(WEBHOOK_PATH)}&per_page=50`,
    ]);
    for (const [, init] of fetchImpl.mock.calls)
      expect((init?.headers as Record<string, string>)["X-API-Key"]).toBe(
        "kapso-key",
      );
    expect(checks.map(({ id, status }) => ({ id, status }))).toEqual([
      { id: "number", status: "ok" },
      { id: "webhook", status: "ok" },
    ]);
    expect(checks[0]!.detail).toContain("+598 99 000 000");
  });

  it("explains a rejected key, a missing webhook, and a mismatched secret", async () => {
    const unauthorized = await run(
      fetchWith([], { error: "Invalid API key" }, 401),
    );
    expect(unauthorized.map((check) => check.status)).toEqual([
      "error",
      "error",
    ]);
    expect(unauthorized[0]!.detail).toContain("rechazó la clave");

    const none = await run(fetchWith([]));
    expect(none[1]).toMatchObject({ status: "error" });
    expect(none[1]!.detail).toContain("whatsapp.message.received");

    const meta = await run(fetchWith([webhook({ kind: "meta", events: [] })]));
    expect(meta[1]!.detail).toContain("tipo Meta");

    const paused = await run(fetchWith([webhook({ active: false })]));
    expect(paused[1]!.detail).toContain("pausado");

    const wrongSecret = await run(fetchWith([webhook()]), "other");
    expect(wrongSecret[1]!.detail).toContain("no coincide");
  });

  it("warns when the number is degraded or the webhook misses status events", async () => {
    const checks = await run(
      fetchWith([webhook({ events: ["whatsapp.message.received"] })], {
        status: "degraded",
        checks: { webhook_verified: { passed: false } },
      }),
    );
    expect(checks.map((check) => check.status)).toEqual(["warning", "warning"]);
    expect(checks[0]!.detail).toContain("verificación de Meta");
    expect(checks[1]!.detail).toContain("whatsapp.message.delivered");
  });
});

describe("WhatsApp templates", () => {
  const body = (text: string, example?: Record<string, unknown>) => ({
    type: "BODY",
    text,
    ...(example ? { example } : {}),
  });

  it("reads a positional template with a static header and footer", () => {
    expect(
      parseMetaTemplate({
        name: "seguimiento",
        language: "es",
        status: "APPROVED",
        category: "MARKETING",
        parameter_format: "POSITIONAL",
        components: [
          { type: "HEADER", format: "TEXT", text: "Novedades" },
          body("Hola {{1}}, te escribe {{2}}. {{1}}, ¿seguimos?", {
            body_text: [["Ana", "Altamira"]],
          }),
          { type: "FOOTER", text: "Responde para continuar." },
          {
            type: "BUTTONS",
            buttons: [
              { type: "QUICK_REPLY", text: "Sí" },
              { type: "URL", text: "Ver", url: "https://altamira.uy/" },
              { type: "PHONE_NUMBER", text: "Llamar", phone_number: "+598" },
            ],
          },
        ],
      }),
    ).toEqual({
      name: "seguimiento",
      language: "es",
      status: "APPROVED",
      category: "MARKETING",
      headerText: "Novedades",
      bodyText: "Hola {{1}}, te escribe {{2}}. {{1}}, ¿seguimos?",
      footerText: "Responde para continuar.",
      variables: [
        { key: "1", named: false, example: "Ana" },
        { key: "2", named: false, example: "Altamira" },
      ],
      unsupportedReason: null,
    });
  });

  it("orders positional variables by number, as Meta reads them", () => {
    const template = parseMetaTemplate({
      name: "orden",
      language: "es",
      components: [body("El {{2}} te llama {{1}}.")],
    });
    expect(template?.variables.map((variable) => variable.key)).toEqual([
      "1",
      "2",
    ]);
  });

  it("reads named variables with their examples", () => {
    const template = parseMetaTemplate({
      name: "saludo",
      language: "es_AR",
      category: "UTILITY",
      parameter_format: "NAMED",
      components: [
        body("Hola {{first_name}}, tu asesor es {{advisor}}.", {
          body_text_named_params: [
            { param_name: "advisor", example: "Vicky" },
            { param_name: "first_name", example: "Ana" },
          ],
        }),
      ],
    });
    expect(template).toMatchObject({
      headerText: null,
      footerText: null,
      variables: [
        { key: "first_name", named: true, example: "Ana" },
        { key: "advisor", named: true, example: "Vicky" },
      ],
      unsupportedReason: null,
    });
  });

  it("returns null without a name, language, or body text", () => {
    expect(
      parseMetaTemplate({ language: "es", components: [body("x")] }),
    ).toBeNull();
    expect(
      parseMetaTemplate({ name: "a", components: [body("x")] }),
    ).toBeNull();
    expect(
      parseMetaTemplate({
        name: "a",
        language: "es",
        components: [{ type: "HEADER", format: "TEXT", text: "x" }],
      }),
    ).toBeNull();
    expect(parseMetaTemplate("nope")).toBeNull();
  });

  it("explains templates the panel cannot send with body text alone", () => {
    const reasonOf = (components: unknown[]) =>
      parseMetaTemplate({
        name: "x",
        language: "es",
        components: [body("Hola {{1}}"), ...components],
      })?.unsupportedReason;
    expect(reasonOf([{ type: "HEADER", format: "IMAGE" }])).toContain(
      "una imagen en el encabezado",
    );
    expect(reasonOf([{ type: "HEADER", format: "DOCUMENT" }])).toContain(
      "un documento",
    );
    expect(
      reasonOf([{ type: "HEADER", format: "TEXT", text: "Hola {{1}}" }]),
    ).toContain("encabezado de la plantilla tiene una variable");
    expect(
      reasonOf([
        {
          type: "BUTTONS",
          buttons: [
            { type: "URL", text: "Ver", url: "https://altamira.uy/{{1}}" },
          ],
        },
      ]),
    ).toContain("enlace con variable");
    expect(
      reasonOf([{ type: "BUTTONS", buttons: [{ type: "COPY_CODE" }] }]),
    ).toContain("necesita datos al enviarla");
    expect(
      reasonOf([
        { type: "BUTTONS", buttons: [{ type: "FLOW", text: "Abrir" }] },
      ]),
    ).toContain("necesita datos al enviarla");
    expect(reasonOf([{ type: "CAROUSEL", cards: [] }])).toContain("carrusel");
    expect(reasonOf([{ type: "LIMITED_TIME_OFFER" }])).toContain(
      "tiempo limitado",
    );
    expect(reasonOf([])).toBeNull();
  });

  it("renders header, body with its values, and footer", () => {
    const template = {
      headerText: "Novedades",
      bodyText: "Hola {{1}}, te llamamos el {{2}}.",
      footerText: "Altamira",
      variables: [
        { key: "1", named: false, example: null },
        { key: "2", named: false, example: null },
      ],
    };
    expect(renderTemplateText(template, ["Ana", "martes"])).toBe(
      "Novedades\n\nHola Ana, te llamamos el martes.\n\nAltamira",
    );
    // A value still missing keeps its placeholder.
    expect(
      renderTemplateText({ ...template, headerText: null, footerText: null }, [
        "Ana",
      ]),
    ).toBe("Hola Ana, te llamamos el {{2}}.");
  });

  it("cleans values Meta would refuse (newlines, bare CR, tabs, 4+ spaces)", () => {
    expect(
      sanitizeTemplateParameter("  Ana\nMaría\r\nPérez\rSolís\tGómez  "),
    ).toBe("Ana María Pérez Solís Gómez");
    expect(sanitizeTemplateParameter("a     b   c")).toBe("a b   c");
  });

  it("builds Meta's body parameters and validates them", () => {
    const positional = [
      { key: "1", named: false, example: null },
      { key: "2", named: false, example: null },
    ];
    expect(
      buildTemplateBodyParameters(positional, ["Ana\n", " martes\t10 "]),
    ).toEqual([{ text: "Ana" }, { text: "martes 10" }]);
    expect(
      buildTemplateBodyParameters(
        [{ key: "first_name", named: true, example: null }],
        ["Ana"],
      ),
    ).toEqual([{ text: "Ana", parameterName: "first_name" }]);
    expect(buildTemplateBodyParameters([], [])).toBeUndefined();

    expect(() => buildTemplateBodyParameters(positional, ["Ana"])).toThrow(
      new TemplateParameterError(
        "La plantilla tiene 2 variables y llegaron 1.",
      ),
    );
    expect(() => buildTemplateBodyParameters([], ["x"])).toThrow(
      TemplateParameterError,
    );
    expect(() =>
      buildTemplateBodyParameters(positional, ["Ana", " \n "]),
    ).toThrow("Completa la variable {{2}}.");
    expect(() =>
      buildTemplateBodyParameters(positional, ["Ana", "x".repeat(1025)]),
    ).toThrow("supera los 1024 caracteres");
  });
});

describe("listApprovedKapsoTemplates", () => {
  const options = (fetchImpl: ReturnType<typeof mockFetch>) => ({
    apiKey: "kapso-key",
    fetchImpl,
  });
  const template = (name: string, language: string, status = "APPROVED") => ({
    name,
    language,
    status,
    category: "MARKETING",
    components: [{ type: "BODY", text: `Hola desde ${name}` }],
  });
  const kapso = (pages: Record<string, unknown>) =>
    mockFetch((url) => {
      const parsed = new URL(url);
      if (
        parsed.pathname ===
        "/platform/v1/whatsapp/phone_numbers/647015955153740"
      )
        return Response.json({ data: { business_account_id: "1029384756" } });
      if (
        parsed.pathname === "/meta/whatsapp/v24.0/1029384756/message_templates"
      )
        return Response.json(pages[parsed.searchParams.get("after") ?? ""]);
      return Response.json({}, { status: 500 });
    });

  it("follows the pages, keeps only approved templates, and sorts them", async () => {
    const fetchImpl = kapso({
      "": {
        data: [
          template("seguimiento", "es"),
          template("pendiente", "es", "PENDING"),
          template("bienvenida", "es_AR"),
        ],
        paging: { cursors: { after: "c1" }, next: "https://next" },
      },
      c1: {
        data: [
          template("bienvenida", "es"),
          template("rechazada", "es", "REJECTED"),
          { name: "sin_cuerpo", language: "es", status: "APPROVED" },
        ],
        paging: { cursors: { before: "c1", after: "c2" } },
      },
    });
    const templates = await listApprovedKapsoTemplates(
      options(fetchImpl),
      "647015955153740",
    );
    expect(templates.map((item) => [item.name, item.language])).toEqual([
      ["bienvenida", "es"],
      ["bienvenida", "es_AR"],
      ["seguimiento", "es"],
    ]);
    // Number lookup + 2 pages: the last page has no `next` and is not full.
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(String(fetchImpl.mock.calls[1]![0])).toBe(
      "https://api.kapso.ai/meta/whatsapp/v24.0/1029384756/message_templates?limit=100&status=APPROVED",
    );
    expect(String(fetchImpl.mock.calls[2]![0])).toContain("after=c1");
    for (const [, init] of fetchImpl.mock.calls)
      expect(init?.method ?? "GET").toBe("GET");
  });

  it("stops on cycling cursors, ignores empty next strings, and deduplicates templates", async () => {
    const fetchImpl = kapso({
      "": {
        data: [template("seguimiento", "es")],
        paging: { cursors: { after: "c1" }, next: "https://next-1" },
      },
      c1: {
        data: [template("seguimiento", "es"), template("otra", "es")],
        paging: { cursors: { after: "c2" }, next: "https://next-2" },
      },
      c2: {
        data: [template("otra", "es")],
        paging: { cursors: { after: "c1" }, next: "https://loop" },
      },
    });
    const templates = await listApprovedKapsoTemplates(
      options(fetchImpl),
      "647015955153740",
    );
    expect(templates.map((item) => item.name)).toEqual(["otra", "seguimiento"]);
    // Lookup + 3 pages; cycling back to c1 breaks immediately.
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("looks up one approved template by exact name and language in a single query", async () => {
    const fetchImpl = mockFetch((url) => {
      const parsed = new URL(url);
      if (parsed.pathname.includes("/phone_numbers/"))
        return Response.json({ data: { business_account_id: "1029384756" } });
      expect(parsed.searchParams.get("name")).toBe("seguimiento");
      expect(parsed.searchParams.get("status")).toBe("APPROVED");
      return Response.json({
        data: [
          template("seguimiento_extra", "es"),
          template("seguimiento", "es", "PENDING"),
          template("seguimiento", "es_AR", "APPROVED"),
        ],
      });
    });
    const found = await findApprovedKapsoTemplate(
      options(fetchImpl),
      "647015955153740",
      { name: "seguimiento", language: "es_AR" },
    );
    expect(found).toMatchObject({ name: "seguimiento", language: "es_AR" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const missing = await findApprovedKapsoTemplate(
      options(fetchImpl),
      "647015955153740",
      { name: "seguimiento", language: "es" },
    );
    expect(missing).toBeNull();
  });

  it("includes pending and rejected templates when includeAll is true, ordered approved first", async () => {
    const fetchImpl = kapso({
      "": {
        data: [
          template("z_rechazada", "es", "REJECTED"),
          template("a_pendiente", "es", "PENDING"),
          template("b_aprobada", "es", "APPROVED"),
        ],
      },
    });
    const templates = await listApprovedKapsoTemplates(
      options(fetchImpl),
      "647015955153740",
      { includeAll: true },
    );
    expect(templates.map((item) => [item.name, item.status])).toEqual([
      ["b_aprobada", "APPROVED"],
      ["a_pendiente", "PENDING"],
      ["z_rechazada", "REJECTED"],
    ]);
    expect(String(fetchImpl.mock.calls[1]![0])).toBe(
      "https://api.kapso.ai/meta/whatsapp/v24.0/1029384756/message_templates?limit=100",
    );
  });

  it("stops after 5 pages", async () => {
    const fetchImpl = mockFetch((url) =>
      url.includes("/phone_numbers/")
        ? Response.json({ data: { business_account_id: "1029384756" } })
        : Response.json({
            data: [template(`t${Math.random()}`, "es")],
            paging: {
              cursors: { after: `c${Math.random()}` },
              next: "https://next",
            },
          }),
    );
    const templates = await listApprovedKapsoTemplates(
      options(fetchImpl),
      "647015955153740",
    );
    expect(templates).toHaveLength(5);
    expect(fetchImpl).toHaveBeenCalledTimes(6);
  });

  it("maps Kapso failures to reasons in Spanish", async () => {
    const failing = (status: number, on: "number" | "templates") =>
      mockFetch((url) =>
        on === "number" || !url.includes("/phone_numbers/")
          ? Response.json({ error: { message: "nope" } }, { status })
          : Response.json({ data: { business_account_id: "1029384756" } }),
      );
    const cases: Array<[ReturnType<typeof mockFetch>, string, string]> = [
      [failing(401, "number"), "unauthorized", "clave de API"],
      [failing(404, "number"), "not_found", "Phone number ID"],
      [failing(429, "templates"), "rate_limited", "limitando"],
      [failing(500, "templates"), "api_error", "Kapso respondió 500"],
      [
        mockFetch(() => Response.json({ data: {} })),
        "missing_account",
        "cuenta de WhatsApp Business",
      ],
      [
        mockFetch(() => {
          throw new TypeError("fetch failed");
        }),
        "unreachable",
        "No se pudo conectar con Kapso",
      ],
    ];
    for (const [fetchImpl, kind, message] of cases) {
      const error = await listApprovedKapsoTemplates(
        options(fetchImpl),
        "647015955153740",
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(KapsoTemplatesError);
      expect(error).toMatchObject({ kind });
      expect((error as Error).message).toContain(message);
    }
  });
});
