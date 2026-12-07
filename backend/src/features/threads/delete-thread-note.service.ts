import type { AppContext } from "../../context.js";
import type { CompanyAccess } from "../../http/company-access.js";
import { findNoteToChange } from "./find-note-to-change.js";

/** Only whoever wrote the note deletes it, or a platform admin through support access. */
export async function deleteThreadNote(
  ctx: AppContext,
  access: CompanyAccess,
  threadId: string,
  noteId: string,
): Promise<void> {
  const note = await findNoteToChange(
    ctx,
    access,
    threadId,
    noteId,
    "Solo quien escribió la nota puede eliminarla.",
  );
  // Already gone (a second click, another tab) is the outcome the caller asked for.
  await ctx.db.threadNote.deleteMany({ where: { id: note.id } });
}
