import { z } from "zod";
import {
  KAPSO_API_BASE_URL,
  kapsoErrorOf,
  kapsoRequest,
  type KapsoClientOptions,
  type KapsoResponse,
} from "./kapso-api.js";
import {
  cleanText,
  cleanUsername,
  digitsOf,
  IGNORED_TYPES,
  kapsoExtensionSchema,
  kapsoMessageContent,
  kapsoMessageSchema,
} from "./kapso-message.js";

export type KapsoHistoryMessage = {
  waMessageId: string;
  direction: "inbound" | "outbound";
  /** Contact phone digits (no +), when present. */
  phone: string | null;
  bsuid: string | null;
  username: string | null;
  contactName: string | null;
  type: string;
  body: string;
  mediaMimeType: string | null;
  mediaFileName: string | null;
  /** Outbound delivery status when present: sent, delivered, read, failed. */
  status: string | null;
  /** Outbound and written in the company's WhatsApp Business App (Kapso origin `business_app`). */
  fromWhatsappApp: boolean;
  sentAt: Date;
};

export type KapsoHistoryResult = {
  messages: KapsoHistoryMessage[];
  pagesFetched: number;
  /** Messages of this number that could not be read: no contact id, or no valid time. */
  skipped: number;
  /** Stopped at `maxPages` while Kapso still had older pages. */
  truncated: boolean;
  /** Kapso kept answering 429 after every retry: `messages` holds the pages read before that. */
  rateLimited: boolean;
};

/** Spanish `message`, for the panel. `status` is Kapso's HTTP status, 0 when it never answered. */
export class KapsoHistoryError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "KapsoHistoryError";
  }
}

export const MAX_HISTORY_PAGES = 200;
/** Pause between pages, so a long history stays under Kapso's rate limit. */
export const PAGE_DELAY_MS = 500;
/** Waits after a 429 when Kapso sends no `Retry-After`; one retry per entry. */
export const RATE_LIMIT_BACKOFF_MS = [5_000, 10_000, 20_000, 30_000];
/** Never wait longer than this on one `Retry-After`. */
const MAX_RETRY_AFTER_MS = 60_000;
/** Total time one run may spend waiting out 429s before it keeps what it has. */
export const MAX_RATE_LIMIT_WAIT_MS = 120_000;
/** Kapso's maximum page size for List messages. */
const PAGE_SIZE = 100;
const OUTBOUND_STATUSES = new Set(["sent", "delivered", "read", "failed"]);

const timeSchema = z.union([z.string(), z.number()]).nullish();

/** https://docs.kapso.ai/api/platform/v1/messages/list-messages */
const historyMessageSchema = kapsoMessageSchema.extend({
  timestamp: timeSchema,
  recipient: z.string().nullish(),
  username: z.string().nullish(),
  kapso: kapsoExtensionSchema
    .extend({
      contact_name: z.string().nullish(),
      created_at: timeSchema,
    })
    .optional(),
});

const pageSchema = z
  .object({
    data: z.array(z.unknown()),
    paging: z
      .object({
        next: z.string().nullish(),
        cursors: z.object({ after: z.string().nullish() }).loose().nullish(),
      })
      .loose()
      .nullish(),
  })
  .loose();

type Paging = z.infer<typeof pageSchema>["paging"];

/** Unix seconds, unix milliseconds (numeric string or number), or an ISO date. */
export function parseKapsoTime(
  value: string | number | null | undefined,
): Date | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  let ms: number;
  if (/^\d+(\.\d+)?$/.test(text)) {
    const number = Number(text);
    ms = number > 1e12 ? number : number * 1000;
  } else {
    ms = Date.parse(text);
  }
  return Number.isFinite(ms) && ms > 0 ? new Date(ms) : null;
}

/** Kapso documents `paging.next` as the cursor itself; a URL carries it in `after`. */
function nextCursorOf(paging: Paging): string | null {
  const next = paging?.next?.trim();
  if (!next) return null;
  if (!/^(https?:\/\/|\/)/.test(next)) return next;
  try {
    return (
      new URL(next, KAPSO_API_BASE_URL).searchParams.get("after") ||
      cleanText(paging?.cursors?.after)
    );
  } catch {
    return null;
  }
}

function historyErrorOf(response: KapsoResponse): KapsoHistoryError {
  if (response.status === 401)
    return new KapsoHistoryError(
      401,
      "kapso_unauthorized",
      "Kapso rechazó la clave de API. Revisa que sea una clave del proyecto donde está conectado el número.",
    );
  if (response.status === 404)
    return new KapsoHistoryError(
      404,
      "kapso_not_found",
      "Kapso no encuentra ese Phone number ID en el proyecto de esta clave.",
    );
  if (response.status === 429)
    return new KapsoHistoryError(
      429,
      "kapso_rate_limited",
      "Kapso limita las consultas por minuto. Prueba de nuevo en un rato.",
    );
  return new KapsoHistoryError(
    response.status,
    "kapso_error",
    `Kapso respondió ${response.status} al pedir el historial: ${kapsoErrorOf(response).message}`,
  );
}

type ParsedItem =
  | { kind: "message"; message: KapsoHistoryMessage }
  | { kind: "skipped" }
  | { kind: "ignored" };

function parseItem(item: unknown, phoneNumberId: string): ParsedItem {
  const parsed = historyMessageSchema.safeParse(item);
  if (!parsed.success) return { kind: "skipped" };
  const message = parsed.data;
  const kapso = message.kapso;
  if (kapso?.phone_number_id && kapso.phone_number_id !== phoneNumberId)
    return { kind: "ignored" };
  const direction = kapso?.direction;
  if (direction !== "inbound" && direction !== "outbound")
    return { kind: "ignored" };
  if (IGNORED_TYPES.has(message.type)) return { kind: "ignored" };

  const inbound = direction === "inbound";
  const phone =
    digitsOf(inbound ? message.from : message.to) ||
    digitsOf(kapso?.phone_number) ||
    null;
  const recipientId = [message.recipient, message.to].find(
    (value) => !!value && /[a-zA-Z]/.test(value),
  );
  const bsuid =
    cleanText(inbound ? message.from_user_id : message.to_user_id) ??
    cleanText(kapso?.business_scoped_user_id) ??
    cleanText(
      inbound ? message.from_parent_user_id : message.to_parent_user_id,
    ) ??
    cleanText(kapso?.parent_business_scoped_user_id) ??
    (inbound ? null : cleanText(recipientId));
  const sentAt =
    parseKapsoTime(message.timestamp) ?? parseKapsoTime(kapso?.created_at);
  if ((!phone && !bsuid) || !sentAt) return { kind: "skipped" };

  const content = kapsoMessageContent(message);
  const body =
    content.body.trim() ||
    (content.type === "text" || content.type === "template"
      ? (cleanText(kapso?.content) ?? "")
      : "");
  const status =
    !inbound && kapso?.status && OUTBOUND_STATUSES.has(kapso.status)
      ? kapso.status
      : null;
  return {
    kind: "message",
    message: {
      waMessageId: message.id,
      direction,
      phone,
      bsuid,
      username:
        cleanUsername(kapso?.username) ??
        (inbound ? cleanUsername(message.username) : null),
      contactName: cleanText(kapso?.contact_name),
      type: content.type,
      body,
      mediaMimeType: content.mediaMimeType,
      mediaFileName: content.mediaFileName,
      status,
      fromWhatsappApp: !inbound && kapso?.origin === "business_app",
      sentAt,
    },
  };
}

/**
 * Reads the number's message history from Kapso's List messages (newest first), page by page,
 * leaving out messages older than `since` (Kapso has no date filter). It stops after a page
 * where every dated message is older: one old message is not enough, because chats Kapso
 * copied in when the number was connected keep their original WhatsApp times and are not
 * strictly in order. Pauses between pages and waits out a 429 before asking for the same page
 * again; when Kapso still refuses, or the waits add up past `MAX_RATE_LIMIT_WAIT_MS`, returns
 * what it read so far. Only reads: nothing is sent and no media is downloaded.
 */
export async function fetchKapsoMessageHistory(
  options: KapsoClientOptions,
  input: {
    phoneNumberId: string;
    maxPages?: number;
    /** Leave out, and stop paging at, messages older than this. */
    since?: Date;
    sleep: (ms: number) => Promise<void>;
  },
): Promise<KapsoHistoryResult> {
  const maxPages = input.maxPages ?? MAX_HISTORY_PAGES;
  const since = input.since?.getTime() ?? null;
  const result: KapsoHistoryResult = {
    messages: [],
    pagesFetched: 0,
    skipped: 0,
    truncated: false,
    rateLimited: false,
  };
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  let waitedMs = 0;
  for (;;) {
    const query = new URLSearchParams({
      phone_number_id: input.phoneNumberId,
      limit: String(PAGE_SIZE),
    });
    if (cursor) query.set("after", cursor);
    let response: KapsoResponse;
    for (let retry = 0; ; retry += 1) {
      try {
        response = await kapsoRequest(
          options,
          `/platform/v1/whatsapp/messages?${query}`,
          { timeoutMs: 20_000 },
        );
      } catch {
        throw new KapsoHistoryError(
          0,
          "kapso_unreachable",
          "No se pudo conectar con Kapso.",
        );
      }
      if (response.status !== 429 || retry >= RATE_LIMIT_BACKOFF_MS.length)
        break;
      const wait = Math.min(
        response.retryAfterMs ?? RATE_LIMIT_BACKOFF_MS[retry]!,
        MAX_RETRY_AFTER_MS,
      );
      if (waitedMs + wait > MAX_RATE_LIMIT_WAIT_MS) break;
      waitedMs += wait;
      await input.sleep(wait);
    }
    if (response.status === 429 && result.pagesFetched > 0) {
      result.rateLimited = true;
      break;
    }
    if (!response.ok) throw historyErrorOf(response);
    const page = pageSchema.safeParse(response.json);
    if (!page.success)
      throw new KapsoHistoryError(
        response.status,
        "kapso_bad_response",
        "Kapso devolvió el historial en un formato inesperado.",
      );
    result.pagesFetched += 1;

    let older = 0;
    let inWindow = 0;
    for (const item of page.data.data) {
      const parsed = parseItem(item, input.phoneNumberId);
      if (parsed.kind === "message") {
        if (since !== null && parsed.message.sentAt.getTime() < since) {
          older += 1;
          continue;
        }
        inWindow += 1;
        result.messages.push(parsed.message);
      } else if (parsed.kind === "skipped") result.skipped += 1;
    }

    const next = nextCursorOf(page.data.paging);
    if (
      (older > 0 && inWindow === 0) ||
      !next ||
      page.data.data.length === 0 ||
      seenCursors.has(next)
    )
      break;
    if (result.pagesFetched >= maxPages) {
      result.truncated = true;
      break;
    }
    seenCursors.add(next);
    cursor = next;
    await input.sleep(PAGE_DELAY_MS);
  }
  return result;
}
