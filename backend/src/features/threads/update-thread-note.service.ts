import type { AppContext } from "../../context.js";
import type { CompanyAccess } from "../../http/company-access.js";
import { notFound } from "../../lib/http-error.js";
import { noteSelect, toThreadNoteDto } from "./note-dto.js";
import { findNoteToChange } from "./find-note-to-change.js";

/** Only whoever wrote the note edits it, or a platform admin through support access. */
export async function updateThreadNote(
  ctx: AppContext,
  access: CompanyAccess,
  threadId: string,
  noteId: string,
  body: string,
) {
  const note = await findNoteToChange(
    ctx,
    access,
    threadId,
    noteId,
    "Solo quien escribió la nota puede editarla.",
  );
  const updated = await ctx.db.threadNote.updateMany({
    where: { id: note.id },
    data: { body },
  });
  if (updated.count === 0) throw notFound("Nota no encontrada");
  const row = await ctx.db.threadNote.findUnique({
    where: { id: note.id },
    select: noteSelect,
  });
  if (!row) throw notFound("Nota no encontrada");
  return toThreadNoteDto(row);
}
