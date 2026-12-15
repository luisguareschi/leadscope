import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { sendSafeStoredFile } from "../../http/safe-file-response.js";
import { parseInput } from "../../http/validate.js";
import { notFound } from "../../lib/http-error.js";
import { fileParamsSchema } from "./knowledge-params.js";

export function downloadKnowledgeFileController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("downloadKnowledgeFile", {
    summary: "Descargar archivo original de conocimiento",
    params: fileParamsSchema,
    responseContentType: "application/octet-stream",
    rawHandler: async (req, res) => {
      const { companyId } = companyAccessOf(req);
      const { id } = parseInput(fileParamsSchema, req.params);
      const file = await ctx.db.knowledgeFile.findFirst({
        where: { id, companyId },
        select: { name: true, mimeType: true, storagePath: true },
      });
      if (!file?.storagePath) {
        throw notFound("Archivo original no disponible.");
      }
      const stored = await ctx.storage.download(file.storagePath);
      sendSafeStoredFile(res, {
        data: stored.data,
        mimeType:
          file.mimeType || stored.contentType || "application/octet-stream",
        fileName: file.name,
      });
    },
  });
}
