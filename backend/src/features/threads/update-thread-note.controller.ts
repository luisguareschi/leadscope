import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { parseInput } from "../../http/validate.js";
import { noteBodySchema, noteParamsSchema } from "./note-params.js";
import { updateThreadNote } from "./update-thread-note.service.js";

export function updateThreadNoteController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const access = companyAccessOf(req);
    const { id, noteId } = parseInput(noteParamsSchema, req.params);
    const { body } = parseInput(noteBodySchema, req.body ?? {});
    res.json({
      note: await updateThreadNote(ctx, access, id, noteId, body),
    });
  };
}
