import { loadCompanyById } from "../../companies/load-company.js";
import type { AppContext } from "../../context.js";
import type { CompanyAccess } from "../../http/company-access.js";
import { removeStorageIfUnreferenced } from "../../integrations/storage/cleanup.js";
import { badRequest, notFound } from "../../lib/http-error.js";
import { toKnowledgeFileDto } from "./knowledge-dto.js";
import {
  assertFileNameFree,
  loadFolders,
  renamedFileName,
  withKnowledgeLock,
} from "./knowledge-folders.js";
import { prepareMarkdownDocument } from "./prepare-markdown.js";
import {
  assertFitsCompanyTotal,
  assertFitsFileCharLimit,
  type KnowledgeVisibility,
} from "./prepare-upload.js";
import { knowledgeStoragePath } from "./upload-knowledge-file.service.js";

/** Updates the Markdown content (and optionally name/description) of an existing `.md` file. */
export async function updateKnowledgeDocument(
  ctx: AppContext,
  access: CompanyAccess,
  fileId: string,
  input: {
    content: string;
    name?: string;
    description?: string | null;
  },
) {
  const found = await ctx.db.knowledgeFile.findFirst({
    where: { id: fileId, companyId: access.companyId },
  });
  if (!found) throw notFound("Archivo no encontrado");
  if (found.format !== "md") {
    throw badRequest(
      "Solo se pueden editar directamente archivos Markdown (.md).",
      "not_markdown_document",
    );
  }
  const company = await loadCompanyById(
    ctx.db,
    access.companyId,
    ctx.encryptionKey,
  );
  const targetName =
    input.name !== undefined
      ? renamedFileName(found.name, input.name)
      : found.name;
  const prepared = prepareMarkdownDocument(company, {
    name: targetName,
    content: input.content,
    visibility: found.visibility as KnowledgeVisibility,
    includeInPrompt: found.includeInPrompt,
  });
  const { buffer, ...metadata } = prepared;
  const storagePath = knowledgeStoragePath(company.id, metadata.name);
  await ctx.storage.upload(storagePath, buffer, metadata.mimeType);

  let oldStoragePath: string | null = null;
  let result: { file: ReturnType<typeof toKnowledgeFileDto> };
  try {
    result = await withKnowledgeLock(ctx, company.id, async (tx) => {
      const current = await tx.knowledgeFile.findFirst({
        where: { id: fileId, companyId: company.id },
      });
      if (!current) throw notFound("Archivo no encontrado");
      if (current.format !== "md") {
        throw badRequest(
          "Solo se pueden editar directamente archivos Markdown (.md).",
          "not_markdown_document",
        );
      }
      const name =
        input.name !== undefined
          ? renamedFileName(current.name, input.name)
          : current.name;
      const nameKey = name.toLowerCase();
      if (nameKey !== current.nameKey) {
        await assertFileNameFree(tx, await loadFolders(tx, company.id), {
          companyId: company.id,
          folderId: current.folderId,
          nameKey,
          exceptId: current.id,
        });
      }
      if (current.includeInPrompt) {
        assertFitsFileCharLimit(company, metadata.charCount);
        await assertFitsCompanyTotal(
          tx,
          company,
          metadata.charCount,
          current.id,
        );
      }
      const description =
        input.description === undefined
          ? current.description
          : input.description?.trim() || null;
      oldStoragePath = current.storagePath ?? null;
      const saved = await tx.knowledgeFile.update({
        where: { id: current.id },
        data: {
          uploadedById: access.operatorId,
          name,
          nameKey,
          sizeBytes: metadata.sizeBytes,
          sha256: metadata.sha256,
          text: metadata.text,
          charCount: metadata.charCount,
          mimeType: metadata.mimeType,
          storagePath,
          description,
          updatedAt: new Date(),
        },
        include: { uploadedBy: { select: { email: true } } },
      });
      return { file: toKnowledgeFileDto(saved) };
    });
  } catch (error) {
    await ctx.storage.remove([storagePath]).catch(() => undefined);
    throw error;
  }

  if (oldStoragePath) {
    await removeStorageIfUnreferenced(ctx, [oldStoragePath]).catch(
      () => undefined,
    );
  }
  return result;
}
