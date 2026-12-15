import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { deleteKnowledgeFile } from "./delete-knowledge-file.service.js";
import { fileParamsSchema } from "./knowledge-params.js";

export function deleteKnowledgeFileController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("deleteKnowledgeFile", {
    summary: "Eliminar un archivo de conocimiento",
    params: fileParamsSchema,
    status: 204,
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      const { id } = parseInput(fileParamsSchema, req.params);
      await deleteKnowledgeFile(ctx, companyId, id);
    },
  });
}
