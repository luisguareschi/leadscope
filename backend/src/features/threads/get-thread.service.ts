import { parseCompanyConfig } from "../../companies/company-config.js";
import type { AppContext } from "../../context.js";
import { collectedRows } from "../../conversation/crm-summary.js";
import { notFound } from "../../lib/http-error.js";
import { messageSelect, toMessageDto } from "./message-dto.js";
import { noteSelect, toThreadNoteDto } from "./note-dto.js";
import {
  isLastOutboundFailed,
  threadCompanySelect,
  threadInclude,
  toThreadDto,
} from "./thread-dto.js";

const MAX_MESSAGES = 500;

export async function getThread(
  ctx: AppContext,
  companyId: string,
  threadId: string,
) {
  const thread = await ctx.db.thread.findFirst({
    where: { id: threadId, companyId },
    include: {
      ...threadInclude,
      company: {
        select: { ...threadCompanySelect, name: true, config: true },
      },
    },
  });
  if (!thread) throw notFound("Conversación no encontrada");
  const [messages, notes, lastOutboundFailed] = await Promise.all([
    ctx.db.message.findMany({
      where: { threadId },
      orderBy: [{ sentAt: "desc" }, { createdAt: "desc" }],
      take: MAX_MESSAGES,
      select: messageSelect,
    }),
    ctx.db.threadNote.findMany({
      where: { threadId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: noteSelect,
    }),
    isLastOutboundFailed(ctx.db, threadId),
  ]);
  const { company } = thread;
  return {
    thread: toThreadDto(thread, lastOutboundFailed),
    /** The company's items with what the lead said, then values under keys no item has anymore. */
    fields: collectedRows(
      thread.collected,
      parseCompanyConfig(company.config, company.name),
    ),
    messages: messages.reverse().map(toMessageDto),
    /** Internal notes, oldest first. Only the panel sees them. */
    notes: notes.map(toThreadNoteDto),
  };
}
