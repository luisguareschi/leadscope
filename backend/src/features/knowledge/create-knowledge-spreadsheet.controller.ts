import type { RequestHandler } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { parseInput } from "../../http/validate.js";
import { createKnowledgeSpreadsheet } from "./create-knowledge-spreadsheet.service.js";

const booleanField = z
  .union([z.boolean(), z.enum(["true", "false"])])
  .transform((value) =>
    typeof value === "boolean" ? value : value === "true",
  );

const bodySchema = z.strictObject({
  name: z.string().max(400),
  format: z.enum(["xlsx", "csv"]),
  folderId: z
    .string()
    .max(64)
    .optional()
    .transform((value) => value || null),
  visibility: z.enum(["internal", "public"]).optional(),
  includeInPrompt: booleanField.optional(),
  description: z.string().max(300).optional(),
});

export function createKnowledgeSpreadsheetController(
  ctx: AppContext,
): RequestHandler {
  return async (req, res) => {
    const input = parseInput(bodySchema, req.body ?? {});
    res
      .status(201)
      .json(
        await createKnowledgeSpreadsheet(
          ctx,
          companyAccessOf(req),
          input,
          req.file,
        ),
      );
  };
}
