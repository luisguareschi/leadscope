import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { deleteKnowledgeFolder } from "./delete-knowledge-folder.service.js";
import { folderParamsSchema } from "./knowledge-params.js";

export function deleteKnowledgeFolderController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("deleteKnowledgeFolder", {
    summary: "Eliminar una carpeta de conocimiento y su contenido",
    params: folderParamsSchema,
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      const { id } = parseInput(folderParamsSchema, req.params);
      return deleteKnowledgeFolder(ctx, companyId, id);
    },
  });
}
