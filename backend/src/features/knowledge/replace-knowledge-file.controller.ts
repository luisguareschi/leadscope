import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { fileParamsSchema } from "./knowledge-params.js";
import { replaceKnowledgeFile } from "./replace-knowledge-file.service.js";

export function replaceKnowledgeFileController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("replaceKnowledgeFile", {
    summary: "Reemplazar el contenido de un archivo de conocimiento",
    params: fileParamsSchema,
    body: {
      contentType: "multipart/form-data",
      fileField: "file",
      fileRequired: true,
    },
    handler: async (req) => {
      const { id } = parseInput(fileParamsSchema, req.params);
      return replaceKnowledgeFile(ctx, companyAccessOf(req), id, req.file);
    },
  });
}
