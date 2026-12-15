import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { createKnowledgeFolder } from "./create-knowledge-folder.service.js";
import { folderRefSchema } from "./knowledge-params.js";

const bodySchema = z.strictObject({
  name: z.string().max(400),
  parentId: folderRefSchema.default(null),
});

export function createKnowledgeFolderController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("createKnowledgeFolder", {
    summary: "Crear una carpeta de conocimiento",
    body: bodySchema,
    status: 201,
    handler: async (req) => {
      const { companyId } = companyAccessOf(req);
      const input = parseInput(bodySchema, req.body);
      return createKnowledgeFolder(ctx, companyId, input);
    },
  });
}
