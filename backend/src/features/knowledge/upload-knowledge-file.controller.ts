import { z } from "zod";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { parseInput } from "../../http/validate.js";
import { uploadKnowledgeFile } from "./upload-knowledge-file.service.js";

const booleanField = z
  .union([z.boolean(), z.enum(["true", "false"])])
  .transform((value) =>
    typeof value === "boolean" ? value : value === "true",
  );

/** Multipart text fields next to the file. Missing or empty folderId uploads to the root. */
const bodySchema = z.object({
  folderId: z
    .string()
    .max(64)
    .optional()
    .transform((value) => value || null),
  visibility: z.enum(["internal", "public"]).optional(),
  includeInPrompt: booleanField.optional(),
  description: z.string().max(300).optional(),
});

export function uploadKnowledgeFileController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("uploadKnowledgeFile", {
    summary: "Subir un archivo de conocimiento",
    body: {
      contentType: "multipart/form-data",
      schema: bodySchema,
      fileField: "file",
      fileRequired: true,
    },
    statuses: [200, 201],
    status: (result: { replaced: boolean }) => (result.replaced ? 200 : 201),
    handler: async (req) => {
      const { folderId, visibility, includeInPrompt, description } = parseInput(
        bodySchema,
        req.body ?? {},
      );
      return uploadKnowledgeFile(
        ctx,
        companyAccessOf(req),
        folderId,
        req.file,
        { visibility, includeInPrompt, description },
      );
    },
  });
}
