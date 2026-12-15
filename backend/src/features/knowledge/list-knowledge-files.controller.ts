import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { listKnowledgeFiles } from "./list-knowledge-files.service.js";

export function listKnowledgeFilesController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("listKnowledgeFiles", {
    summary: "Listar archivos y carpetas de conocimiento",
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      return listKnowledgeFiles(ctx, companyId);
    },
  });
}
