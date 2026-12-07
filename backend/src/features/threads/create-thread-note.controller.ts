import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { parseInput } from "../../http/validate.js";
import { createThreadNote } from "./create-thread-note.service.js";
import { noteBodySchema } from "./note-params.js";
import { threadParamsSchema } from "./thread-params.js";

export function createThreadNoteController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const access = companyAccessOf(req);
    const { id } = parseInput(threadParamsSchema, req.params);
    const { body } = parseInput(noteBodySchema, req.body ?? {});
    res
      .status(201)
      .json({ note: await createThreadNote(ctx, access, id, body) });
  };
}
