import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { parseInput } from "../../http/validate.js";
import { fileParamsSchema } from "./knowledge-params.js";
import { saveKnowledgeSpreadsheet } from "./save-knowledge-spreadsheet.service.js";

export function saveKnowledgeSpreadsheetController(
  ctx: AppContext,
): RequestHandler {
  return async (req, res) => {
    const { id } = parseInput(fileParamsSchema, req.params);
    res.json(
      await saveKnowledgeSpreadsheet(ctx, companyAccessOf(req), id, req.file),
    );
  };
}
