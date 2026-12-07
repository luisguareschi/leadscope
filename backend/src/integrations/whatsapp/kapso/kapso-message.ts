import { z } from "zod";

/**
 * Pieces shared by the webhook parser (`kapso-webhook.ts`) and the history client
 * (`kapso-history.ts`), so both read a Kapso message the same way.
 */

export const transcriptSchema = z
  .union([z.string(), z.object({ text: z.string().nullish() }).loose()])
  .nullish()
  .transform((value) => {
    if (typeof value === "string") return value.trim() || null;
    if (value && typeof value === "object" && typeof value.text === "string") {
      return value.text.trim() || null;
    }
    return null;
  });

export const kapsoExtensionSchema = z
  .object({
    direction: z.string().optional(),
    status: z.string().optional(),
    origin: z.string().optional(),
    passive: z.boolean().optional(),
    phone_number: z.string().nullish(),
    phone_number_id: z.string().nullish(),
    business_scoped_user_id: z.string().nullish(),
    parent_business_scoped_user_id: z.string().nullish(),
    username: z.string().nullish(),
    transcript: transcriptSchema,
    /** Plain text Kapso adds to some messages, such as Business App echoes. */
    // Optional extras: an unexpected shape here must never make Kapso's message unreadable.
    content: z.string().nullish().catch(undefined),
    statuses: z
      .array(z.object({ recipient_id: z.string().nullish() }).loose())
      .nullish()
      .catch(undefined),
    media_url: z.string().nullish(),
    media_data: z
      .object({
        url: z.string().nullish(),
        content_type: z.string().nullish(),
        filename: z.string().nullish(),
      })
      .loose()
      .nullish(),
  })
  .loose();

const META_MESSAGE_UNAVAILABLE_CODE = 131060;

/**
 * Meta's per-message `errors`. Only `code` is read. Anything malformed parses as no
 * errors, so a shape we did not expect never drops the whole inbound message.
 */
const messageErrorsSchema = z
  .array(
    z
      .object({ code: z.union([z.number(), z.string()]).nullish() })
      .loose()
      .nullable(),
  )
  .nullish()
  .catch(null);

/** A message in Meta's Cloud API shape plus Kapso's `kapso` extension. */
export const kapsoMessageSchema = z
  .object({
    id: z.string(),
    timestamp: z.string().optional(),
    type: z.string(),
    from: z.string().nullish(),
    from_user_id: z.string().nullish(),
    from_parent_user_id: z.string().nullish(),
    to: z.string().nullish(),
    to_user_id: z.string().nullish(),
    to_parent_user_id: z.string().nullish(),
    errors: messageErrorsSchema,
    text: z.object({ body: z.string() }).optional(),
    button: z.object({ text: z.string() }).optional(),
    interactive: z
      .object({
        button_reply: z.object({ title: z.string() }).optional(),
        list_reply: z.object({ title: z.string() }).optional(),
      })
      .optional(),
    audio: z
      .object({
        id: z.string().optional(),
        mime_type: z.string().optional(),
        voice: z.boolean().optional(),
      })
      .loose()
      .optional(),
    image: z
      .object({
        id: z.string().optional(),
        mime_type: z.string().optional(),
        caption: z.string().optional(),
      })
      .loose()
      .optional(),
    video: z
      .object({
        id: z.string().optional(),
        mime_type: z.string().optional(),
        caption: z.string().optional(),
      })
      .loose()
      .optional(),
    document: z
      .object({
        id: z.string().optional(),
        mime_type: z.string().optional(),
        filename: z.string().optional(),
        caption: z.string().optional(),
      })
      .loose()
      .optional(),
    kapso: kapsoExtensionSchema.optional(),
  })
  .loose();

type KapsoMessage = z.infer<typeof kapsoMessageSchema>;

/** The fields `kapsoMessageContent` reads, so a schema that extends `kapsoMessageSchema` fits. */
export type KapsoMessageContentInput = Pick<
  KapsoMessage,
  "type" | "text" | "button" | "interactive" | "audio" | "image" | "video"
> & {
  errors?: KapsoMessage["errors"];
  document?: KapsoMessage["document"];
  kapso?: Pick<
    NonNullable<KapsoMessage["kapso"]>,
    "transcript" | "content" | "media_url" | "media_data"
  >;
};

/** Message types that never trigger a reply, and that history sync does not import. */
export const IGNORED_TYPES = new Set([
  "reaction",
  "system",
  "request_welcome",
  "ephemeral",
]);

export type KapsoMessageContent = {
  type: string;
  body: string;
  mediaUrl: string | null;
  mediaId: string | null;
  mediaMimeType: string | null;
  mediaFileName: string | null;
};

export function kapsoMessageContent(
  message: KapsoMessageContentInput,
): KapsoMessageContent {
  const mediaUrl =
    message.kapso?.media_url ?? message.kapso?.media_data?.url ?? null;
  const mediaFileName =
    message.document?.filename ?? message.kapso?.media_data?.filename ?? null;
  switch (message.type) {
    case "text":
      return {
        type: "text",
        body: message.text?.body ?? message.kapso?.content ?? "",
        mediaUrl: null,
        mediaId: null,
        mediaMimeType: null,
        mediaFileName: null,
      };
    case "button":
      return {
        type: "text",
        body: message.button?.text ?? "",
        mediaUrl: null,
        mediaId: null,
        mediaMimeType: null,
        mediaFileName: null,
      };
    case "interactive":
      return {
        type: "text",
        body:
          message.interactive?.button_reply?.title ??
          message.interactive?.list_reply?.title ??
          "",
        mediaUrl: null,
        mediaId: null,
        mediaMimeType: null,
        mediaFileName: null,
      };
    case "audio":
      return {
        type: "audio",
        body: message.kapso?.transcript ?? "",
        mediaUrl,
        mediaId: message.audio?.id ?? null,
        mediaMimeType:
          message.audio?.mime_type ??
          message.kapso?.media_data?.content_type ??
          null,
        mediaFileName,
      };
    case "image":
      return {
        type: "image",
        body: message.image?.caption ?? "",
        mediaUrl,
        mediaId: message.image?.id ?? null,
        mediaMimeType:
          message.image?.mime_type ??
          message.kapso?.media_data?.content_type ??
          null,
        mediaFileName,
      };
    case "video":
      return {
        type: "video",
        body: message.video?.caption ?? "",
        mediaUrl,
        mediaId: message.video?.id ?? null,
        mediaMimeType:
          message.video?.mime_type ??
          message.kapso?.media_data?.content_type ??
          null,
        mediaFileName,
      };
    case "document":
      return {
        type: "document",
        body: message.document?.caption ?? "",
        mediaUrl,
        mediaId: message.document?.id ?? null,
        mediaMimeType:
          message.document?.mime_type ??
          message.kapso?.media_data?.content_type ??
          null,
        mediaFileName,
      };
    case "unsupported": {
      const isUnavailable = Boolean(
        message.errors?.some(
          (err) => Number(err?.code) === META_MESSAGE_UNAVAILABLE_CODE,
        ) ||
        (message.kapso?.content &&
          /\bError\s+131060\b/i.test(message.kapso.content)),
      );
      return {
        type: isUnavailable ? "unavailable" : "unsupported",
        body: "",
        mediaUrl: null,
        mediaId: null,
        mediaMimeType: null,
        mediaFileName: null,
      };
    }
    default:
      return {
        type: message.type,
        body: "",
        mediaUrl,
        mediaId: null,
        mediaMimeType: message.kapso?.media_data?.content_type ?? null,
        mediaFileName,
      };
  }
}

/** Extracts digits from a phone-like string; rejects strings with letters (e.g. BSUIDs like CO.123…). */
export const digitsOf = (value: string | null | undefined) =>
  value && !/[a-zA-Z]/.test(value) ? value.replace(/\D/g, "") : "";

export const cleanText = (value: string | null | undefined): string | null =>
  value?.trim() || null;

export const cleanUsername = (
  value: string | null | undefined,
): string | null => value?.trim().replace(/^@+/, "") || null;
