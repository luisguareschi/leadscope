import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { parseInput } from "../../http/validate.js";
import { deleteThreadNote } from "./delete-thread-note.service.js";
import { noteParamsSchema } from "./note-params.js";

export function deleteThreadNoteController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const access = companyAccessOf(req);
    const { id, noteId } = parseInput(noteParamsSchema, req.params);
    await deleteThreadNote(ctx, access, id, noteId);
    res.status(204).end();
  };
}
