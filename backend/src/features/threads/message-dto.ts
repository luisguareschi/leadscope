import type { Prisma } from "../../generated/prisma/client.js";

export const messageSelect = {
  id: true,
  direction: true,
  type: true,
  body: true,
  mediaPath: true,
  mediaMimeType: true,
  mediaFileName: true,
  status: true,
  error: true,
  sentAt: true,
  sentByEmail: true,
  sentBySupport: true,
  imported: true,
  sentFromWhatsappApp: true,
} satisfies Prisma.MessageSelect;

type MessageRow = Prisma.MessageGetPayload<{ select: typeof messageSelect }>;

export function toMessageDto(message: MessageRow) {
  const {
    sentByEmail,
    sentBySupport,
    sentFromWhatsappApp,
    mediaPath,
    mediaMimeType,
    mediaFileName,
    ...rest
  } = message;
  return {
    ...rest,
    media: mediaPath
      ? {
          mimeType: mediaMimeType ?? "application/octet-stream",
          fileName: mediaFileName ?? null,
        }
      : null,
    /** Which person wrote it, and where. Null for the assistant, automatic templates, and the lead. */
    sentBy: sentByEmail
      ? { kind: "panel" as const, email: sentByEmail, support: sentBySupport }
      : sentFromWhatsappApp
        ? { kind: "whatsapp_app" as const }
        : null,
  };
}
