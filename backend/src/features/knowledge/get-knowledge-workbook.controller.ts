import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { sendSafeStoredFile } from "../../http/safe-file-response.js";
import { parseInput } from "../../http/validate.js";
import { badRequest, notFound } from "../../lib/http-error.js";
import { fileParamsSchema } from "./knowledge-params.js";
import { MIME_BY_FORMAT } from "./prepare-upload.js";
import {
  spreadsheetEditMode,
  toWorkbookXlsxBuffer,
} from "./spreadsheet-codec.js";

function workbookFileName(format: string, name: string): string {
  if (format === "xlsx" || format === "xls") return name;
  return `${name.replace(/\.[^.]+$/, "")}.xlsx`;
}

export function getKnowledgeWorkbookController(
  ctx: AppContext,
): RequestHandler {
  return async (req, res) => {
    const { companyId } = companyAccessOf(req);
    const { id } = parseInput(fileParamsSchema, req.params);
    const file = await ctx.db.knowledgeFile.findFirst({
      where: { id, companyId },
      select: { name: true, format: true, storagePath: true },
    });
    if (!file) {
      throw notFound("Archivo no encontrado");
    }
    if (spreadsheetEditMode(file.format, file.name) === null) {
      throw badRequest(
        "Este archivo no es una hoja de cálculo.",
        "not_spreadsheet",
      );
    }
    if (!file.storagePath) {
      throw notFound("Archivo original no disponible.");
    }
    const stored = await ctx.storage.download(file.storagePath);
    const workbookData = toWorkbookXlsxBuffer(
      file.format,
      file.name,
      stored.data,
    );
    sendSafeStoredFile(res, {
      data: workbookData,
      mimeType:
        file.format === "xls" ? MIME_BY_FORMAT.xls : MIME_BY_FORMAT.xlsx,
      fileName: workbookFileName(file.format, file.name),
    });
  };
}
