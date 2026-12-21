import type { RequestHandler } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { parseInput } from "../../http/validate.js";
import { fileParamsSchema } from "./knowledge-params.js";
import { updateKnowledgeDocument } from "./update-knowledge-document.service.js";

const bodySchema = z.strictObject({
  content: z.string(),
  name: z.string().max(400).optional(),
  description: z.string().max(300).nullable().optional(),
});

export function updateKnowledgeDocumentController(
  ctx: AppContext,
): RequestHandler {
  return async (req, res) => {
    const { id } = parseInput(fileParamsSchema, req.params);
    const input = parseInput(bodySchema, req.body);
    res.json(
      await updateKnowledgeDocument(ctx, companyAccessOf(req), id, input),
    );
  };
}
