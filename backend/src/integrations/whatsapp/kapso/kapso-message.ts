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

const META_MESSAGE_UNAVAILABLE_CODE = 131060;
const MAX_META_ERROR_CHARS = 500;

/**
 * Meta's per-message / per-status `errors`. Anything malformed parses as no errors,
 * so a shape we did not expect never drops the whole webhook payload.
 */
const messageErrorEntrySchema = z
  .object({
    code: z.union([z.number(), z.string()]).nullish().catch(undefined),
    title: z.string().nullish().catch(undefined),
    message: z.string().nullish().catch(undefined),
    error_data: z
      .object({
        details: z.string().nullish().catch(undefined),
      })
      .loose()
      .nullish()
      .catch(undefined),
  })
  .loose();

const messageErrorsSchema = z
  .array(messageErrorEntrySchema.nullable().catch(null))
  .nullish()
  .catch(null);

export type MetaErrorEntry = z.infer<typeof messageErrorEntrySchema>;

/** Extracts a concise `{ error, errorCode }` from a Meta `errors` array, capped at 500 chars. */
export function extractMetaError(
  errors: ReadonlyArray<MetaErrorEntry | null> | null | undefined,
): { error?: string; errorCode?: number | string } {
  if (!errors?.length) return {};
  for (const entry of errors) {
    if (!entry) continue;
    const rawCode = entry.code;
    const errorCode =
      typeof rawCode === "number"
        ? rawCode
        : typeof rawCode === "string"
          ? rawCode.trim() || undefined
          : undefined;
    const title = cleanText(entry.title);
    const details = cleanText(entry.error_data?.details);
    const message = cleanText(entry.message);

    let rawError: string | null = null;
    if (title && details) {
      rawError =
        details.toLowerCase() === title.toLowerCase()
          ? title
          : `${title}: ${details}`;
    } else if (title) {
      if (!message) {
        rawError = title;
      } else if (message.toLowerCase().includes(title.toLowerCase())) {
        rawError = message;
      } else if (title.toLowerCase().includes(message.toLowerCase())) {
        rawError = title;
      } else {
        rawError = `${title}: ${message}`;
      }
    } else if (details) {
      rawError = details;
    } else if (message) {
      rawError = message;
    }

    const error = rawError
      ? rawError.slice(0, MAX_META_ERROR_CHARS).trim() || undefined
      : undefined;
    if (error || errorCode !== undefined) {
      return {
        ...(error ? { error } : {}),
        ...(errorCode !== undefined ? { errorCode } : {}),
      };
    }
  }
  return {};
}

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
    flow_response: z.unknown().optional(),
    /** Plain text Kapso adds to some messages, such as Business App echoes. */
    // Optional extras: an unexpected shape here must never make Kapso's message unreadable.
    content: z.string().nullish().catch(undefined),
    statuses: z
      .array(
        z
          .object({
            recipient_id: z.string().nullish().catch(undefined),
            status: z.string().nullish().catch(undefined),
            errors: messageErrorsSchema,
          })
          .loose()
          .nullable()
          .catch(null),
      )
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
        type: z.string().nullish().catch(undefined),
        button_reply: z
          .object({ title: z.string().nullish().catch(undefined) })
          .loose()
          .nullish()
          .catch(undefined),
        list_reply: z
          .object({ title: z.string().nullish().catch(undefined) })
          .loose()
          .nullish()
          .catch(undefined),
        nfm_reply: z
          .object({
            response_json: z
              .union([z.string(), z.record(z.string(), z.unknown())])
              .nullish()
              .catch(undefined),
            body: z.string().nullish().catch(undefined),
            name: z.string().nullish().catch(undefined),
          })
          .loose()
          .nullish()
          .catch(undefined),
      })
      .loose()
      .nullish()
      .catch(undefined),
    referral: z
      .object({
        source_type: z.string().nullish().catch(undefined),
        headline: z.string().nullish().catch(undefined),
        body: z.string().nullish().catch(undefined),
      })
      .loose()
      .nullish()
      .catch(undefined),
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
type KapsoInteractive = KapsoMessage["interactive"];
type KapsoNfmReply = NonNullable<NonNullable<KapsoInteractive>["nfm_reply"]>;
type KapsoReferral = KapsoMessage["referral"];

/** The fields `kapsoMessageContent` reads, so a schema that extends `kapsoMessageSchema` fits. */
export type KapsoMessageContentInput = Pick<
  KapsoMessage,
  "type" | "text" | "button" | "interactive" | "audio" | "image" | "video"
> & {
  errors?: KapsoMessage["errors"];
  document?: KapsoMessage["document"];
  referral?: KapsoMessage["referral"];
  kapso?: Pick<
    NonNullable<KapsoMessage["kapso"]>,
    | "direction"
    | "transcript"
    | "content"
    | "flow_response"
    | "media_url"
    | "media_data"
  >;
};

const INTERNAL_FLOW_KEYS = new Set(["flow_token"]);
const MAX_REFERRAL_BODY_CHARS = 240;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInternalFlowKey(key: string): boolean {
  return INTERNAL_FLOW_KEYS.has(key.trim().toLowerCase());
}

function collapseWhitespace(value: string | null | undefined): string | null {
  const cleaned = cleanText(value);
  return cleaned ? cleaned.replace(/\s+/g, " ") : null;
}

function formatFlowFieldLabel(key: string): string {
  const raw = key.trim();
  if (!raw) return "";
  let label = raw;
  const flowBuilderMatch = /^screen_\d+_(.+)$/i.exec(raw);
  if (flowBuilderMatch) {
    const afterScreen = flowBuilderMatch[1]!;
    const withoutIndex = afterScreen.replace(/_\d+$/, "");
    label = withoutIndex.replace(/_+/g, " ").trim()
      ? withoutIndex
      : afterScreen;
  }
  const normalized = label.replace(/_+/g, " ").replace(/\s+/g, " ").trim();
  if (!normalized) return raw;
  return normalized.replace(/^\p{Ll}/u, (char) => char.toUpperCase());
}

function formatFlowFieldValue(value: unknown, depth = 0): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : null;
  }
  if (typeof value === "boolean") return value ? "Sí" : "No";
  if (Array.isArray(value) && depth < 3) {
    const items = value
      .map((item) => formatFlowFieldValue(item, depth + 1))
      .filter((item): item is string => item !== null);
    return items.length > 0 ? items.join(", ") : null;
  }
  if (isPlainObject(value) && depth < 3) {
    const entries: string[] = [];
    for (const [entryKey, entryValue] of Object.entries(value)) {
      if (isInternalFlowKey(entryKey)) continue;
      const formatted = formatFlowFieldValue(entryValue, depth + 1);
      if (formatted === null) continue;
      const label = formatFlowFieldLabel(entryKey);
      if (!label) continue;
      entries.push(`${label}: ${formatted}`);
    }
    return entries.length > 0 ? entries.join(", ") : null;
  }
  return null;
}

function parseNfmFields(
  nfmReply: KapsoNfmReply | null | undefined,
  kapsoFlowResponse: unknown,
): Record<string, unknown> | null {
  const raw = nfmReply?.response_json;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        return isPlainObject(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
  } else if (isPlainObject(raw)) {
    return raw;
  }
  return isPlainObject(kapsoFlowResponse) ? kapsoFlowResponse : null;
}

function formatNfmReply(
  nfmReply: KapsoNfmReply | null | undefined,
  kapsoFlowResponse: unknown,
): string {
  const fields = parseNfmFields(nfmReply, kapsoFlowResponse);
  if (fields) {
    const lines: string[] = [];
    for (const [key, value] of Object.entries(fields)) {
      if (isInternalFlowKey(key)) continue;
      const formatted = formatFlowFieldValue(value);
      if (formatted === null) continue;
      const label = formatFlowFieldLabel(key);
      if (!label) continue;
      lines.push(`- ${label}: ${formatted}`);
    }
    if (lines.length > 0) {
      return `Formulario de WhatsApp:\n${lines.join("\n")}`;
    }
  }
  return nfmReply?.body?.trim() ?? "";
}

function formatInteractiveBody(
  interactive: KapsoInteractive,
  kapsoFlowResponse: unknown,
): string {
  const buttonTitle = cleanText(interactive?.button_reply?.title);
  if (buttonTitle) return buttonTitle;
  const listTitle = cleanText(interactive?.list_reply?.title);
  if (listTitle) return listTitle;
  if (
    interactive?.nfm_reply ||
    interactive?.type === "nfm_reply" ||
    isPlainObject(kapsoFlowResponse)
  ) {
    return formatNfmReply(interactive?.nfm_reply, kapsoFlowResponse);
  }
  return "";
}

function formatReferralContext(referral: KapsoReferral): string | null {
  const headline = collapseWhitespace(referral?.headline);
  const rawBody = collapseWhitespace(referral?.body);
  const bodyChars = rawBody ? Array.from(rawBody) : null;
  const body =
    bodyChars && bodyChars.length > MAX_REFERRAL_BODY_CHARS
      ? `${bodyChars
          .slice(0, MAX_REFERRAL_BODY_CHARS - 1)
          .join("")
          .trimEnd()}…`
      : rawBody;
  const parts: string[] = [];
  if (headline) parts.push(headline);
  if (
    body &&
    (!headline || rawBody!.toLowerCase() !== headline.toLowerCase())
  ) {
    parts.push(body);
  }
  if (parts.length === 0) return null;
  const label =
    referral?.source_type?.trim().toLowerCase() === "post"
      ? "Publicación"
      : "Anuncio";
  return `[${label}: ${parts.join(" - ")}]`;
}

function appendReferralContext(body: string, referral: KapsoReferral): string {
  const referralLine = formatReferralContext(referral);
  if (!referralLine) return body;
  const trimmed = body.trim();
  return trimmed ? `${trimmed}\n\n${referralLine}` : referralLine;
}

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
  const referral =
    message.kapso?.direction === "outbound" ? undefined : message.referral;
  const mediaUrl =
    message.kapso?.media_url ?? message.kapso?.media_data?.url ?? null;
  const mediaFileName =
    message.document?.filename ?? message.kapso?.media_data?.filename ?? null;
  switch (message.type) {
    case "text":
      return {
        type: "text",
        body: appendReferralContext(
          message.text?.body ?? message.kapso?.content ?? "",
          referral,
        ),
        mediaUrl: null,
        mediaId: null,
        mediaMimeType: null,
        mediaFileName: null,
      };
    case "button":
      return {
        type: "text",
        body: appendReferralContext(message.button?.text ?? "", referral),
        mediaUrl: null,
        mediaId: null,
        mediaMimeType: null,
        mediaFileName: null,
      };
    case "interactive":
      return {
        type: "text",
        body: appendReferralContext(
          formatInteractiveBody(
            message.interactive,
            message.kapso?.flow_response,
          ),
          referral,
        ),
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
