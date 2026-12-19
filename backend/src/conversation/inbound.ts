import { decryptSecrets } from "../companies/company-secrets.js";
import type { AppContext } from "../context.js";
import type { Prisma } from "../generated/prisma/client.js";
import { ChannelError } from "../integrations/whatsapp/channel.js";
import {
  downloadKapsoMedia,
  normalizeVisionMimeType,
} from "../integrations/whatsapp/kapso/kapso-channel.js";
import type {
  InboundMessage,
  OutboundEcho,
  StatusUpdate,
} from "../integrations/whatsapp/messages.js";
import { reportError } from "../lib/monitoring.js";
import { e164ToWaId, waIdToE164 } from "../lib/phone.js";
import { isUniqueViolation } from "../lib/prisma.js";
import { crmRequest } from "./crm-sync.js";
import { leadLabelOf } from "./push-notify.js";
import type { PushEvent } from "./push-queue.js";

const PREVIEW_LABELS: Record<string, string> = {
  audio: "Audio",
  image: "Imagen",
  video: "Video",
  sticker: "Sticker",
  document: "Documento",
  location: "Ubicación",
  contacts: "Contacto",
  template: "Plantilla",
  unavailable: "Mensaje no disponible",
  unsupported: "Mensaje no compatible",
};

export function messagePreview(type: string, body: string): string {
  const text = body.replace(/\s+/g, " ").trim();
  const label = type === "text" ? null : (PREVIEW_LABELS[type] ?? "Mensaje");
  const preview = label ? `[${label}]${text ? ` ${text}` : ""}` : text;
  return preview.length > 140 ? `${preview.slice(0, 139)}…` : preview;
}

type NotRecorded = {
  status:
    "duplicate" | "unknown_company" | "archived_company" | "invalid_phone";
};

export type RecordResult =
  { status: "recorded"; threadId: string; needsReply: boolean } | NotRecorded;

export type EchoRecordResult =
  { status: "recorded"; threadId: string } | NotRecorded;

function extensionForMime(mimeType: string): string {
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/gif") return "gif";
  if (mimeType === "image/webp") return "webp";
  return "jpg";
}

type MediaCompany = { id: string; encryptedSecrets: string | null };

/** Fetches a message's media through Kapso. Null when there is nothing we can download. */
async function downloadMessageMedia(
  ctx: AppContext,
  company: MediaCompany,
  message: Pick<InboundMessage, "mediaUrl" | "mediaId">,
  maxBytes?: number,
) {
  if (!message.mediaUrl && !message.mediaId) return null;
  const apiKey = decryptSecrets(
    company.encryptedSecrets,
    ctx.encryptionKey,
  ).kapsoApiKey;
  if (!apiKey && !message.mediaUrl) return null;
  return downloadKapsoMedia({
    apiKey: apiKey ?? "",
    mediaUrl: message.mediaUrl,
    mediaId: message.mediaId,
    maxBytes,
    fetchImpl: ctx.integrations.kapsoFetch,
  });
}

const safeIdOf = (waMessageId: string) =>
  waMessageId.replace(/[^a-zA-Z0-9._-]/g, "_");

async function storeInboundImage(
  ctx: AppContext,
  company: MediaCompany,
  message: InboundMessage,
): Promise<{
  mediaPath: string;
  mediaMimeType: string;
  mediaFileName: string;
} | null> {
  if (message.type !== "image") return null;
  if (!message.mediaUrl && !message.mediaId) return null;
  try {
    const downloaded = await downloadMessageMedia(ctx, company, message);
    if (!downloaded) {
      ctx.logger.warn(
        { companyId: company.id, waMessageId: message.waMessageId },
        "inbound image could not be downloaded or validated; continuing without vision",
      );
      return null;
    }
    const mimeType =
      normalizeVisionMimeType(downloaded.mimeType) ??
      normalizeVisionMimeType(message.mediaMimeType);
    if (!mimeType) return null;
    const ext = extensionForMime(mimeType);
    const fileName = message.mediaFileName?.trim() || `imagen.${ext}`;
    const mediaPath = `${company.id}/messages/inbound-${safeIdOf(message.waMessageId)}.${ext}`;
    await ctx.storage.upload(mediaPath, downloaded.data, mimeType);
    return { mediaPath, mediaMimeType: mimeType, mediaFileName: fileName };
  } catch (error) {
    ctx.logger.warn(
      { err: error, companyId: company.id, waMessageId: message.waMessageId },
      "failed to download or store inbound image; continuing without vision",
    );
    reportError(error, {
      job: "inbound_image_download",
      companyId: company.id,
      waMessageId: message.waMessageId,
    });
    return null;
  }
}

/** Same cap as a file an advisor attaches in the panel composer. */
const MAX_ECHO_MEDIA_BYTES = 15 * 1024 * 1024;

/** Keeps a copy of an image or document an advisor sent from the Business App, so the panel can show it. */
async function storeEchoMedia(
  ctx: AppContext,
  company: MediaCompany,
  echo: OutboundEcho,
): Promise<{ mediaPath: string; mediaMimeType: string } | null> {
  if (echo.type !== "image" && echo.type !== "document") return null;
  try {
    const downloaded = await downloadMessageMedia(
      ctx,
      company,
      echo,
      MAX_ECHO_MEDIA_BYTES,
    );
    if (!downloaded) return null;
    const mimeType = echo.mediaMimeType || downloaded.mimeType;
    const ext =
      echo.mediaFileName?.match(/\.([a-zA-Z0-9]{1,10})$/)?.[1]?.toLowerCase() ??
      (echo.type === "image" ? extensionForMime(mimeType) : "bin");
    const mediaPath = `${company.id}/messages/whatsapp-app-${safeIdOf(echo.waMessageId)}.${ext}`;
    await ctx.storage.upload(mediaPath, downloaded.data, mimeType);
    return { mediaPath, mediaMimeType: mimeType };
  } catch (error) {
    ctx.logger.warn(
      { err: error, companyId: company.id, waMessageId: echo.waMessageId },
      "failed to download or store a WhatsApp Business App attachment; storing metadata only",
    );
    return null;
  }
}

function companyForNumber(ctx: AppContext, phoneNumberId: string) {
  return ctx.db.company.findUnique({
    where: { whatsappPhoneNumberId: phoneNumberId },
    select: {
      id: true,
      archivedAt: true,
      hubspotEnabled: true,
      assistantPaused: true,
      encryptedSecrets: true,
    },
  });
}

type Contact = {
  phone: string | null;
  waId: string | null;
  bsuid: string | null;
  username: string | null;
};

function contactOf(
  waId: string | null,
  bsuid: string | null | undefined,
  username: string | null | undefined,
): Contact {
  const phone = waId ? waIdToE164(waId) : null;
  return {
    phone,
    waId: phone ? e164ToWaId(phone) : null,
    bsuid: bsuid?.trim() || null,
    username: username?.trim().replace(/^@+/, "") || null,
  };
}

const contactThreadSelect = {
  id: true,
  phone: true,
  waId: true,
  bsuid: true,
  username: true,
  name: true,
  assignedToId: true,
  paused: true,
  pausedAt: true,
  needsHuman: true,
  lastMessageAt: true,
  crmSyncedAt: true,
  crmPendingAction: true,
} as const satisfies Prisma.ThreadSelect;

/**
 * Finds the lead's thread by BSUID first, then by phone (Kapso/Meta recommendation), and the
 * identifiers it may take: missing ones, or a new phone number for the same BSUID, as long as
 * that does not collide with another thread.
 */
async function findContactThread(
  ctx: AppContext,
  tx: Prisma.TransactionClient,
  companyId: string,
  contact: Contact,
) {
  const { phone, waId, bsuid, username } = contact;
  const byBsuid = bsuid
    ? await tx.thread.findUnique({
        where: { companyId_bsuid: { companyId, bsuid } },
        select: contactThreadSelect,
      })
    : null;
  const byPhone = phone
    ? await tx.thread.findUnique({
        where: { companyId_phone: { companyId, phone } },
        select: contactThreadSelect,
      })
    : null;

  if (byBsuid && byPhone && byBsuid.id !== byPhone.id) {
    ctx.logger.warn(
      { companyId, bsuidThreadId: byBsuid.id, phoneThreadId: byPhone.id },
      "kapso message matched separate BSUID and phone threads; keeping BSUID thread",
    );
  }

  const existing = byBsuid ?? byPhone;
  if (!existing) return null;
  const gainsPhone = Boolean(
    phone &&
    existing.phone !== phone &&
    (!byPhone || byPhone.id === existing.id),
  );
  const canSetBsuid = Boolean(
    bsuid && !existing.bsuid && (!byBsuid || byBsuid.id === existing.id),
  );
  return {
    existing,
    gainsPhone,
    identity: {
      ...(gainsPhone ? { phone, waId } : {}),
      ...(!gainsPhone && waId && existing.phone === phone ? { waId } : {}),
      ...(canSetBsuid ? { bsuid } : {}),
      ...(username ? { username } : {}),
    } satisfies Prisma.ThreadUpdateInput,
  };
}

async function recordOnce(
  ctx: AppContext,
  message: InboundMessage,
): Promise<RecordResult> {
  const company = await companyForNumber(ctx, message.phoneNumberId);
  if (!company) return { status: "unknown_company" };
  // Archived: the number is ignored, as if it belonged to no company. Nothing is stored.
  if (company.archivedAt) return { status: "archived_company" };
  const contact = contactOf(message.from, message.bsuid, message.username);
  if (!contact.phone && !contact.bsuid) return { status: "invalid_phone" };

  // Avoid duplicate downloads if Meta/Kapso redelivered the same message.
  const duplicate = await ctx.db.message.findUnique({
    where: { waMessageId: message.waMessageId },
    select: { id: true },
  });
  if (duplicate) return { status: "duplicate" };

  const storedImage = await storeInboundImage(ctx, company, message);
  const preview = messagePreview(
    message.type,
    message.body || storedImage?.mediaFileName || "",
  );
  const recorded = await ctx.db.$transaction(async (tx) => {
    const match = await findContactThread(ctx, tx, company.id, contact);
    const thread = match
      ? await tx.thread.update({
          where: { id: match.existing.id },
          data: {
            ...match.identity,
            // The profile name only fills an empty name: a name a person edited in the panel stays.
            ...(!match.existing.name && message.profileName
              ? { name: message.profileName }
              : {}),
            lastInboundAt: message.sentAt,
            lastMessageAt: message.sentAt,
            lastMessagePreview: preview,
            followUpCount: 0,
            lastFollowUpAt: null,
            followUpAttempts: 0,
            followUpNextAttemptAt: null,
            postWindowFollowUpCount: 0,
            lastPostWindowFollowUpAt: null,
            postWindowFollowUpAttempts: 0,
            postWindowFollowUpNextAttemptAt: null,
          },
          select: contactThreadSelect,
        })
      : await tx.thread.create({
          data: {
            companyId: company.id,
            ...contact,
            name: message.profileName,
            lastInboundAt: message.sentAt,
            lastMessageAt: message.sentAt,
            lastMessagePreview: preview,
            followUpCount: 0,
            lastFollowUpAt: null,
            followUpAttempts: 0,
            followUpNextAttemptAt: null,
            postWindowFollowUpCount: 0,
            lastPostWindowFollowUpAt: null,
            postWindowFollowUpAttempts: 0,
            postWindowFollowUpNextAttemptAt: null,
          },
          select: contactThreadSelect,
        });
    // Every lead goes to the CRM from their first message, even one who is disqualified later.
    // Also re-sync when a previously phone-less (or changed-number) BSUID thread gains a phone.
    const crmRequested =
      company.hubspotEnabled === true &&
      ((thread.crmSyncedAt === null && thread.crmPendingAction === null) ||
        Boolean(match?.gainsPhone));
    if (crmRequested) {
      await tx.thread.update({
        where: { id: thread.id },
        data: crmRequest("update"),
      });
    }
    // While the company assistant is paused or a person handles the thread, the bot treats new
    // messages as already seen so resuming does not trigger a burst of late replies.
    const botSilent =
      company.assistantPaused || thread.paused || thread.needsHuman;
    await tx.message.create({
      data: {
        companyId: company.id,
        threadId: thread.id,
        direction: "inbound",
        type: message.type,
        body: message.body,
        mediaPath: storedImage?.mediaPath ?? null,
        mediaMimeType:
          storedImage?.mediaMimeType ?? message.mediaMimeType ?? null,
        mediaFileName:
          storedImage?.mediaFileName ?? message.mediaFileName ?? null,
        waMessageId: message.waMessageId,
        sentAt: message.sentAt,
        handledAt: botSilent ? ctx.now() : null,
      },
    });
    const pushEvent: PushEvent | null = !match
      ? {
          kind: "new_lead",
          companyId: company.id,
          threadId: thread.id,
          leadLabel: leadLabelOf(thread),
          preview,
          source: "whatsapp",
        }
      : botSilent
        ? {
            kind: "paused_reply",
            companyId: company.id,
            threadId: thread.id,
            assignedToId: thread.assignedToId,
            leadLabel: leadLabelOf(thread),
            preview,
          }
        : null;
    return {
      result: {
        status: "recorded" as const,
        threadId: thread.id,
        needsReply: !botSilent,
      },
      crmRequested,
      pushEvent,
    };
  });
  // In the background, after the message is stored: the webhook's 200 never waits for HubSpot or push.
  if (recorded.crmRequested) ctx.crm.schedule(recorded.result.threadId);
  if (recorded.pushEvent) ctx.push.enqueue(recorded.pushEvent);
  return recorded.result;
}

async function recordEchoOnce(
  ctx: AppContext,
  echo: OutboundEcho,
): Promise<EchoRecordResult> {
  const company = await companyForNumber(ctx, echo.phoneNumberId);
  if (!company) return { status: "unknown_company" };
  if (company.archivedAt) return { status: "archived_company" };
  const contact = contactOf(echo.to, echo.bsuid, echo.username);
  if (!contact.phone && !contact.bsuid) return { status: "invalid_phone" };

  // Kapso can report one Business App message as both `received` and `sent`: download it once.
  const duplicate = await ctx.db.message.findUnique({
    where: { waMessageId: echo.waMessageId },
    select: { id: true },
  });
  if (duplicate) return { status: "duplicate" };

  const storedMedia = await storeEchoMedia(ctx, company, echo);
  const preview = messagePreview(
    echo.type,
    echo.body || echo.mediaFileName || "",
  );
  const now = ctx.now();
  const recorded = await ctx.db.$transaction(async (tx) => {
    const match = await findContactThread(ctx, tx, company.id, contact);
    let threadId: string;
    // A BSUID-only lead whose number shows up on the echo: HubSpot gets the phone too.
    const crmRequested =
      company.hubspotEnabled === true && Boolean(match?.gainsPhone);
    if (match) {
      const { existing } = match;
      // A person is handling the lead, as with a reply from the panel: the assistant pauses and
      // treats what the lead already wrote as seen. Stage, assignee, and HubSpot stay as they are.
      await tx.thread.update({
        where: { id: existing.id },
        data: {
          ...match.identity,
          ...(echo.profileName && !existing.name
            ? { name: echo.profileName }
            : {}),
          ...(crmRequested ? crmRequest("update") : {}),
          paused: true,
          pausedAt: existing.paused ? existing.pausedAt : now,
          needsHuman: false,
          needsHumanReason: null,
          followUpAttempts: 0,
          followUpNextAttemptAt: null,
          postWindowFollowUpAttempts: 0,
          postWindowFollowUpNextAttemptAt: null,
          // A late echo never covers a newer message in the list.
          ...(!existing.lastMessageAt || existing.lastMessageAt <= echo.sentAt
            ? { lastMessageAt: echo.sentAt, lastMessagePreview: preview }
            : {}),
        },
      });
      await tx.message.updateMany({
        where: { threadId: existing.id, direction: "inbound", handledAt: null },
        data: { handledAt: now },
      });
      threadId = existing.id;
    } else {
      // The company wrote first from the app. HubSpot gets the lead when they write.
      ({ id: threadId } = await tx.thread.create({
        data: {
          companyId: company.id,
          ...contact,
          name: echo.profileName,
          paused: true,
          pausedAt: now,
          lastMessageAt: echo.sentAt,
          lastMessagePreview: preview,
        },
        select: { id: true },
      }));
    }
    await tx.message.create({
      data: {
        companyId: company.id,
        threadId,
        direction: "outbound",
        type: echo.type,
        body: echo.body,
        mediaPath: storedMedia?.mediaPath ?? null,
        mediaMimeType: storedMedia?.mediaMimeType ?? echo.mediaMimeType ?? null,
        mediaFileName: echo.mediaFileName ?? null,
        waMessageId: echo.waMessageId,
        status: "sent",
        sentFromWhatsappApp: true,
        sentAt: echo.sentAt,
      },
    });
    return { threadId, crmRequested };
  });
  if (recorded.crmRequested) ctx.crm.schedule(recorded.threadId);
  return { status: "recorded", threadId: recorded.threadId };
}

const MAX_UNIQUE_RETRIES = 3;

/**
 * Runs `record` again when it lost a race on a unique key: concurrent first messages from the same
 * new lead both insert a thread. A message that is already stored is a duplicate delivery.
 */
async function recordIdempotently<T>(
  ctx: AppContext,
  waMessageId: string,
  record: () => Promise<T>,
): Promise<T | { status: "duplicate" }> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await record();
    } catch (error) {
      if (!isUniqueViolation(error) || attempt >= MAX_UNIQUE_RETRIES) {
        throw error;
      }
      const existing = await ctx.db.message.findUnique({
        where: { waMessageId },
        select: { id: true },
      });
      if (existing) return { status: "duplicate" };
    }
  }
}

/** Stores one inbound WhatsApp message. Safe to call twice with the same delivery. */
export function recordInboundMessage(
  ctx: AppContext,
  message: InboundMessage,
): Promise<RecordResult> {
  return recordIdempotently(ctx, message.waMessageId, () =>
    recordOnce(ctx, message),
  );
}

/**
 * Stores a message the company wrote from the WhatsApp Business App and pauses the assistant on
 * that thread. Safe to call twice with the same message.
 */
export function recordOutboundEcho(
  ctx: AppContext,
  echo: OutboundEcho,
): Promise<EchoRecordResult> {
  return recordIdempotently(ctx, echo.waMessageId, () =>
    recordEchoOnce(ctx, echo),
  );
}

const STATUS_RANK = ["sent", "delivered", "read"];

/**
 * Applies a delivery receipt to one company's message without moving a status backwards
 * (receipts can arrive out of order). Asynchronous `failed` webhooks also persist the
 * provider error and report once to Sentry.
 */
export async function applyStatusUpdate(
  ctx: AppContext,
  companyId: string,
  update: StatusUpdate,
): Promise<void> {
  if (update.status === "failed") {
    const errorCode = update.errorCode ?? undefined;
    const errorMessage =
      update.error?.trim().slice(0, 500) ||
      (errorCode !== undefined ? `Error ${errorCode}` : undefined);
    const updated = await ctx.db.message.updateMany({
      where: {
        companyId,
        waMessageId: update.waMessageId,
        OR: [{ status: null }, { status: { not: "failed" } }],
      },
      data: {
        status: "failed",
        ...(errorMessage ? { error: errorMessage } : {}),
      },
    });
    if (updated.count > 0) {
      const err = new ChannelError(
        errorMessage ?? "WhatsApp message delivery failed",
        errorCode,
      );
      ctx.logger.error(
        {
          err,
          companyId,
          waMessageId: update.waMessageId,
          errorCode,
        },
        "whatsapp message delivery failed",
      );
      reportError(
        err,
        {
          job: "whatsapp_delivery_status",
          companyId,
          waMessageId: update.waMessageId,
          errorCode,
        },
        {
          fingerprint: [
            "whatsapp_delivery_status",
            String(errorCode ?? "unknown"),
          ],
        },
      );
    }
    return;
  }

  const rank = STATUS_RANK.indexOf(update.status);
  if (rank === -1) return;
  const lower = STATUS_RANK.slice(0, rank);
  await ctx.db.message.updateMany({
    where: {
      companyId,
      waMessageId: update.waMessageId,
      OR: [{ status: null }, { status: { in: lower } }],
    },
    data: { status: update.status },
  });
}
