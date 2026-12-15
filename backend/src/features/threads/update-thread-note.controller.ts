import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { noteBodySchema, noteParamsSchema } from "./note-params.js";
import { updateThreadNote } from "./update-thread-note.service.js";

export function updateThreadNoteController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("updateThreadNote", {
    summary: "Editar una nota interna de una conversación",
    params: noteParamsSchema,
    body: noteBodySchema,
    handler: async (req) => {
      const access = companyAccessOf(req);
      const { id, noteId } = parseInput(noteParamsSchema, req.params);
      const { body } = parseInput(noteBodySchema, req.body ?? {});
      return {
        note: await updateThreadNote(ctx, access, id, noteId, body),
      };
    },
  });
}
