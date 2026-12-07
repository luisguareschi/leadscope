import type { AppContext } from "../../context.js";
import type { CompanyAccess } from "../../http/company-access.js";
import { forbidden, notFound } from "../../lib/http-error.js";

/**
 * Loads a note of the company's thread that the caller may change: their own (matched by email,
 * which survives the operator row being deleted), or any note through support access.
 */
export async function findNoteToChange(
  ctx: AppContext,
  access: CompanyAccess,
  threadId: string,
  noteId: string,
  denied: string,
) {
  const note = await ctx.db.threadNote.findFirst({
    where: { id: noteId, threadId, companyId: access.companyId },
    select: { id: true, authorEmail: true },
  });
  if (!note) throw notFound("Nota no encontrada");
  const isAuthor =
    note.authorEmail.toLowerCase() === access.actorEmail.toLowerCase();
  if (!isAuthor && !access.support) throw forbidden(denied, "not_note_author");
  return note;
}
