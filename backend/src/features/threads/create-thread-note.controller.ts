import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { createThreadNote } from "./create-thread-note.service.js";
import { noteBodySchema } from "./note-params.js";
import { threadParamsSchema } from "./thread-params.js";

export function createThreadNoteController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("createThreadNote", {
    summary: "Crear una nota interna en una conversación",
    params: threadParamsSchema,
    body: noteBodySchema,
    status: 201,
    handler: async (req) => {
      const access = companyAccessOf(req);
      const { id } = parseInput(threadParamsSchema, req.params);
      const { body } = parseInput(noteBodySchema, req.body ?? {});
      return { note: await createThreadNote(ctx, access, id, body) };
    },
  });
}
