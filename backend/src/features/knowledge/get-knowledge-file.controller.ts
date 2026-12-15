import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { getKnowledgeFile } from "./get-knowledge-file.service.js";
import { fileParamsSchema } from "./knowledge-params.js";

export function getKnowledgeFileController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("getKnowledgeFile", {
    summary: "Obtener detalle y texto extraído de un archivo de conocimiento",
    params: fileParamsSchema,
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      const { id } = parseInput(fileParamsSchema, req.params);
      return getKnowledgeFile(ctx, companyId, id);
    },
  });
}
