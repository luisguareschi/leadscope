import { loadCompanyById } from "../../companies/load-company.js";
import type { AppContext } from "../../context.js";
import { messagePreview } from "../../conversation/inbound.js";
import type { Prisma } from "../../generated/prisma/client.js";
import {
  fetchKapsoMessageHistory,
  KapsoHistoryError,
  type KapsoHistoryMessage,
  type KapsoHistoryResult,
} from "../../integrations/whatsapp/kapso/kapso-history.js";
import { badRequest, HttpError } from "../../lib/http-error.js";
import { e164ToWaId, waIdToE164 } from "../../lib/phone.js";
import { isUniqueViolation } from "../../lib/prisma.js";

export type WhatsappHistorySyncResult = {
  conversationsFound: number;
  threadsCreated: number;
  threadsUpdated: number;
  messagesImported: number;
  messagesSkipped: number;
  pagesFetched: number;
  truncated: boolean;
  /** Kapso kept answering 429: only the newest part of the window was imported. */
  rateLimited: boolean;
};

/** One person's messages, oldest first, with their latest known identifiers. */
export type HistoryContact = {
  /** E.164. */
  phone: string | null;
  waId: string | null;
  bsuid: string | null;
  username: string | null;
  name: string | null;
  messages: KapsoHistoryMessage[];
};

type Normalized = KapsoHistoryMessage & { e164: string | null };

/** How far back a sync reads. Older chats rarely matter to an advisor, and each page costs a request. */
export const HISTORY_DAYS = 14;

/**
 * Messages this recent are left to the live webhook. Imported first, an inbound one would be
 * stored as handled and the webhook would drop it as a duplicate, so the lead would get no reply;
 * an assistant reply sent but not yet stored would clash on its WhatsApp id. The next run picks
 * them up if the webhook never did.
 */
export const LIVE_MESSAGE_MARGIN_MS = 10 * 60 * 1000;

const byTime = (a: KapsoHistoryMessage, b: KapsoHistoryMessage) =>
  a.sentAt.getTime() - b.sentAt.getTime() ||
  (a.waMessageId < b.waMessageId ? -1 : a.waMessageId > b.waMessageId ? 1 : 0);

const latest = <T>(
  messages: Normalized[],
  pick: (message: Normalized) => T | null,
): T | null => {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const value = pick(messages[i]!);
    if (value !== null) return value;
  }
  return null;
};

/**
 * Groups history by person. A message that carries both a BSUID and a phone links them, so the
 * same lead never becomes two threads. Duplicates (same WhatsApp id) keep the first copy, filling
 * in identifiers it lacked.
 */
export function groupHistoryByContact(messages: KapsoHistoryMessage[]): {
  contacts: HistoryContact[];
  skipped: number;
} {
  const unique = new Map<string, Normalized>();
  for (const message of messages) {
    const e164 = message.phone ? waIdToE164(message.phone) : null;
    const seen = unique.get(message.waMessageId);
    if (!seen) {
      unique.set(message.waMessageId, { ...message, e164 });
      continue;
    }
    seen.e164 ??= e164;
    seen.phone ??= message.phone;
    seen.bsuid ??= message.bsuid;
    seen.username ??= message.username;
    seen.contactName ??= message.contactName;
  }

  const parent = new Map<string, string>();
  const find = (key: string): string => {
    let root = key;
    while (parent.get(root) !== root) root = parent.get(root)!;
    for (let node = key; node !== root;) {
      const next = parent.get(node)!;
      parent.set(node, root);
      node = next;
    }
    return root;
  };
  const keyed: Array<{ key: string; message: Normalized }> = [];
  let skipped = 0;
  for (const message of unique.values()) {
    const keys = [
      message.bsuid ? `bsuid:${message.bsuid}` : null,
      message.e164 ? `phone:${message.e164}` : null,
    ].filter((key): key is string => key !== null);
    if (keys.length === 0) {
      skipped += 1;
      continue;
    }
    for (const key of keys) if (!parent.has(key)) parent.set(key, key);
    if (keys.length === 2) {
      const [a, b] = [find(keys[0]!), find(keys[1]!)];
      if (a !== b) parent.set(b, a);
    }
    keyed.push({ key: keys[0]!, message });
  }

  const groups = new Map<string, Normalized[]>();
  for (const { key, message } of keyed) {
    const root = find(key);
    const group = groups.get(root);
    if (group) group.push(message);
    else groups.set(root, [message]);
  }

  const contacts = [...groups.values()].map((group): HistoryContact => {
    group.sort(byTime);
    const phone = latest(group, (message) => message.e164);
    return {
      phone,
      waId: phone ? e164ToWaId(phone) : null,
      bsuid: latest(group, (message) => message.bsuid),
      username: latest(group, (message) => message.username),
      name: latest(group, (message) => message.contactName),
      messages: group.map(({ e164: _e164, ...message }) => message),
    };
  });
  return { contacts, skipped };
}

const threadSelect = {
  id: true,
  phone: true,
  waId: true,
  bsuid: true,
  username: true,
  name: true,
  lastInboundAt: true,
  lastMessageAt: true,
} as const;

function messageRows(
  companyId: string,
  threadId: string,
  messages: KapsoHistoryMessage[],
): Prisma.MessageCreateManyInput[] {
  return messages.map((message) => ({
    companyId,
    threadId,
    direction: message.direction,
    type: message.type,
    body: message.body,
    mediaPath: null,
    mediaMimeType: message.mediaMimeType,
    mediaFileName: message.mediaFileName,
    waMessageId: message.waMessageId,
    status: message.status,
    error: null,
    imported: true,
    sentFromWhatsappApp: message.fromWhatsappApp,
    // Already answered, or never the bot's to answer: the engine must not pick these up.
    handledAt: message.direction === "inbound" ? message.sentAt : null,
    sentByEmail: null,
    sentById: null,
    sentBySupport: false,
    sentAt: message.sentAt,
    createdAt: message.sentAt,
  }));
}

const findLast = (
  messages: KapsoHistoryMessage[],
  direction: KapsoHistoryMessage["direction"],
) => messages.findLast((message) => message.direction === direction) ?? null;

type ContactOutcome = "created" | "updated" | "unchanged";

async function persistContact(
  ctx: AppContext,
  companyId: string,
  contact: HistoryContact,
): Promise<{ outcome: ContactOutcome; imported: number }> {
  return ctx.db.$transaction(async (tx) => {
    const byBsuid = contact.bsuid
      ? await tx.thread.findUnique({
          where: { companyId_bsuid: { companyId, bsuid: contact.bsuid } },
          select: threadSelect,
        })
      : null;
    const byPhone = contact.phone
      ? await tx.thread.findUnique({
          where: { companyId_phone: { companyId, phone: contact.phone } },
          select: threadSelect,
        })
      : null;
    const existing = byBsuid ?? byPhone;

    // Only what LeadScope does not have yet: the thread's own fields follow these messages.
    const stored = await tx.message.findMany({
      where: {
        waMessageId: { in: contact.messages.map((m) => m.waMessageId) },
      },
      select: { waMessageId: true },
    });
    const storedIds = new Set(stored.map((row) => row.waMessageId));
    const fresh = contact.messages.filter(
      (message) => !storedIds.has(message.waMessageId),
    );
    const first = fresh[0];
    const last = fresh.at(-1);
    if (!first || !last) return { outcome: "unchanged", imported: 0 };
    const lastInbound = findLast(fresh, "inbound");
    const lastOutbound = findLast(fresh, "outbound");
    const preview = messagePreview(
      last.type,
      last.body || last.mediaFileName || "",
    );

    if (!existing) {
      // Past conversations someone else already had: the bot stays out until a person resumes it.
      const thread = await tx.thread.create({
        data: {
          companyId,
          phone: contact.phone,
          waId: contact.waId,
          bsuid: contact.bsuid,
          username: contact.username,
          name: contact.name,
          source: "whatsapp",
          stage: lastOutbound ? "contacted" : "qualifying",
          state: lastOutbound ? "answer" : "greeting",
          paused: true,
          pausedAt: ctx.now(),
          needsHuman: false,
          contactedAt: lastOutbound?.sentAt ?? null,
          crmPendingAction: null,
          crmSyncedAt: null,
          createdAt: first.sentAt,
          lastInboundAt: lastInbound?.sentAt ?? null,
          lastMessageAt: last.sentAt,
          lastMessagePreview: preview,
        },
        select: { id: true },
      });
      const inserted = await tx.message.createMany({
        data: messageRows(companyId, thread.id, fresh),
        skipDuplicates: true,
      });
      return { outcome: "created", imported: inserted.count };
    }

    const inserted = await tx.message.createMany({
      data: messageRows(companyId, existing.id, fresh),
      skipDuplicates: true,
    });
    if (inserted.count === 0) return { outcome: "unchanged", imported: 0 };
    // Never touches the stage, pause, assignee, or CRM state: only fills gaps and moves times on.
    const canSetPhone = Boolean(
      contact.phone &&
      !existing.phone &&
      (!byPhone || byPhone.id === existing.id),
    );
    const canSetBsuid = Boolean(
      contact.bsuid &&
      !existing.bsuid &&
      (!byBsuid || byBsuid.id === existing.id),
    );
    await tx.thread.update({
      where: { id: existing.id },
      data: {
        ...(canSetPhone ? { phone: contact.phone, waId: contact.waId } : {}),
        ...(!canSetPhone &&
        !existing.waId &&
        existing.phone &&
        existing.phone === contact.phone
          ? { waId: contact.waId }
          : {}),
        ...(canSetBsuid ? { bsuid: contact.bsuid } : {}),
        ...(!existing.username && contact.username
          ? { username: contact.username }
          : {}),
        ...(!existing.name && contact.name ? { name: contact.name } : {}),
        ...(lastInbound &&
        (!existing.lastInboundAt || lastInbound.sentAt > existing.lastInboundAt)
          ? { lastInboundAt: lastInbound.sentAt }
          : {}),
        ...(!existing.lastMessageAt || last.sentAt > existing.lastMessageAt
          ? { lastMessageAt: last.sentAt, lastMessagePreview: preview }
          : {}),
      },
    });
    return { outcome: "updated", imported: inserted.count };
  });
}

function httpErrorOf(error: KapsoHistoryError): HttpError {
  if (error.status === 401 || error.status === 404)
    return new HttpError(400, error.message, error.code);
  if (error.status === 429)
    return new HttpError(429, error.message, error.code);
  return new HttpError(502, error.message, error.code);
}

/**
 * Configuración → Integraciones → WhatsApp (Kapso) → Sincronizar historial. Imports the number's
 * conversations of the last `HISTORY_DAYS` days from Kapso. New threads start paused; nothing is answered, followed up, or
 * written to HubSpot. Safe to run again: messages already stored are skipped.
 */
export async function syncWhatsappHistory(
  ctx: AppContext,
  companyId: string,
): Promise<WhatsappHistorySyncResult> {
  const company = await loadCompanyById(ctx.db, companyId, ctx.encryptionKey);
  const phoneNumberId = company.whatsappPhoneNumberId;
  const apiKey = company.secrets.kapsoApiKey;
  if (!phoneNumberId || !apiKey)
    throw badRequest(
      "Guarda el Phone number ID y la clave de API de Kapso antes de sincronizar el historial.",
      "whatsapp_not_configured",
    );

  let history: KapsoHistoryResult;
  try {
    history = await fetchKapsoMessageHistory(
      { apiKey, fetchImpl: ctx.integrations.kapsoFetch },
      {
        phoneNumberId,
        since: new Date(ctx.now().getTime() - HISTORY_DAYS * 86_400_000),
        sleep: ctx.sleep,
      },
    );
  } catch (error) {
    if (error instanceof KapsoHistoryError) throw httpErrorOf(error);
    throw error;
  }

  const settledBefore = ctx.now().getTime() - LIVE_MESSAGE_MARGIN_MS;
  const { contacts, skipped } = groupHistoryByContact(
    history.messages.filter(
      (message) => message.sentAt.getTime() <= settledBefore,
    ),
  );
  const result: WhatsappHistorySyncResult = {
    conversationsFound: contacts.length,
    threadsCreated: 0,
    threadsUpdated: 0,
    messagesImported: 0,
    messagesSkipped: history.skipped + skipped,
    pagesFetched: history.pagesFetched,
    truncated: history.truncated,
    rateLimited: history.rateLimited,
  };
  for (const contact of contacts) {
    let persisted: Awaited<ReturnType<typeof persistContact>>;
    try {
      persisted = await persistContact(ctx, companyId, contact);
    } catch (error) {
      // A live message created this lead's thread mid-sync: the second pass finds it.
      if (!isUniqueViolation(error)) throw error;
      persisted = await persistContact(ctx, companyId, contact);
    }
    if (persisted.outcome === "created") result.threadsCreated += 1;
    if (persisted.outcome === "updated") result.threadsUpdated += 1;
    result.messagesImported += persisted.imported;
  }
  ctx.logger.info({ companyId, ...result }, "kapso history synced");
  return result;
}
