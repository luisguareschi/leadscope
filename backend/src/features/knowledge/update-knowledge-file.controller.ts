import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { fileParamsSchema, folderRefSchema } from "./knowledge-params.js";
import { updateKnowledgeFile } from "./update-knowledge-file.service.js";

const bodySchema = z.strictObject({
  name: z.string().max(400).optional(),
  folderId: folderRefSchema.optional(),
  visibility: z.enum(["internal", "public"]).optional(),
  includeInPrompt: z.boolean().optional(),
  description: z.string().max(300).nullable().optional(),
});

export function updateKnowledgeFileController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("updateKnowledgeFile", {
    summary: "Actualizar metadatos o ubicación de un archivo de conocimiento",
    params: fileParamsSchema,
    body: bodySchema,
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      const { id } = parseInput(fileParamsSchema, req.params);
      const change = parseInput(bodySchema, req.body);
      return updateKnowledgeFile(ctx, companyId, id, change);
    },
  });
}
