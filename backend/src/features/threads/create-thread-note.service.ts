import type { AppContext } from "../../context.js";
import type { CompanyAccess } from "../../http/company-access.js";
import { notFound } from "../../lib/http-error.js";
import { noteSelect, toThreadNoteDto } from "./note-dto.js";

/**
 * An internal note on a thread. It never reaches the lead, the assistant, or HubSpot, and it does
 * not pause the bot, assign the thread, or need WhatsApp's reply window.
 */
export async function createThreadNote(
  ctx: AppContext,
  access: CompanyAccess,
  threadId: string,
  body: string,
) {
  const { companyId, operatorId, actorEmail, support } = access;
  const thread = await ctx.db.thread.findFirst({
    where: { id: threadId, companyId },
    select: { id: true },
  });
  if (!thread) throw notFound("Conversación no encontrada");
  const note = await ctx.db.threadNote.create({
    data: {
      companyId,
      threadId,
      body,
      authorId: operatorId,
      authorEmail: actorEmail,
      authorSupport: support,
    },
    select: noteSelect,
  });
  return toThreadNoteDto(note);
}
