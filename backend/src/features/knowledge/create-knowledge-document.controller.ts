import type { RequestHandler } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { parseInput } from "../../http/validate.js";
import { createKnowledgeDocument } from "./create-knowledge-document.service.js";
import { folderRefSchema } from "./knowledge-params.js";

const bodySchema = z.strictObject({
  name: z.string().max(400),
  content: z.string(),
  folderId: folderRefSchema.optional(),
  visibility: z.enum(["internal", "public"]).optional(),
  includeInPrompt: z.boolean().optional(),
  description: z.string().max(300).nullable().optional(),
});

export function createKnowledgeDocumentController(
  ctx: AppContext,
): RequestHandler {
  return async (req, res) => {
    const input = parseInput(bodySchema, req.body);
    res
      .status(201)
      .json(await createKnowledgeDocument(ctx, companyAccessOf(req), input));
  };
}
