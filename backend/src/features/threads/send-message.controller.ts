import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import {
  MAX_MANUAL_MESSAGE_CHARS,
  sendManualMessage,
} from "./send-message.service.js";
import { threadParamsSchema } from "./thread-params.js";

const jsonBodySchema = z
  .strictObject({
    body: z
      .string()
      .trim()
      .max(
        MAX_MANUAL_MESSAGE_CHARS,
        `WhatsApp acepta hasta ${MAX_MANUAL_MESSAGE_CHARS} caracteres por mensaje.`,
      )
      .optional(),
    knowledgeFileId: z.string().trim().min(1).max(64).optional(),
  })
  .refine((data) => Boolean(data.body?.trim() || data.knowledgeFileId), {
    message: "Escribe un mensaje.",
    path: ["body"],
  });

const multipartBodySchema = z.object({
  body: z
    .string()
    .trim()
    .max(
      MAX_MANUAL_MESSAGE_CHARS,
      `WhatsApp acepta hasta ${MAX_MANUAL_MESSAGE_CHARS} caracteres por mensaje.`,
    )
    .optional(),
});

export function sendMessageController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("sendThreadMessage", {
    summary: "Enviar un mensaje manual o archivo al lead",
    params: threadParamsSchema,
    bodies: {
      "application/json": { schema: jsonBodySchema },
      "multipart/form-data": {
        schema: multipartBodySchema,
        fileField: "file",
        fileRequired: true,
      },
    },
    status: 201,
    handler: async (req) => {
      const access = companyAccessOf(req);
      const { id } = parseInput(threadParamsSchema, req.params);
      if (req.file) {
        const { body } = parseInput(multipartBodySchema, req.body ?? {});
        return sendManualMessage(ctx, access, id, { body, file: req.file });
      }
      const { body, knowledgeFileId } = parseInput(
        jsonBodySchema,
        req.body ?? {},
      );
      return sendManualMessage(ctx, access, id, { body, knowledgeFileId });
    },
  });
}
