import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { deleteThreadNote } from "./delete-thread-note.service.js";
import { noteParamsSchema } from "./note-params.js";

export function deleteThreadNoteController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("deleteThreadNote", {
    summary: "Eliminar una nota interna de una conversación",
    params: noteParamsSchema,
    status: 204,
    handler: async (req) => {
      const access = companyAccessOf(req);
      const { id, noteId } = parseInput(noteParamsSchema, req.params);
      await deleteThreadNote(ctx, access, id, noteId);
    },
  });
}
