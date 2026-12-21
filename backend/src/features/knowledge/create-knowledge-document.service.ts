import { loadCompanyById } from "../../companies/load-company.js";
import type { AppContext } from "../../context.js";
import type { CompanyAccess } from "../../http/company-access.js";
import { toKnowledgeFileDto } from "./knowledge-dto.js";
import {
  assertFileNameFree,
  assertFolder,
  loadFolders,
  withKnowledgeLock,
} from "./knowledge-folders.js";
import { prepareMarkdownDocument } from "./prepare-markdown.js";
import {
  assertFitsCompanyTotal,
  type KnowledgeVisibility,
} from "./prepare-upload.js";
import { knowledgeStoragePath } from "./upload-knowledge-file.service.js";

/** Creates a Markdown (.md) document directly in Conocimiento without overwriting existing files. */
export async function createKnowledgeDocument(
  ctx: AppContext,
  access: CompanyAccess,
  input: {
    name: string;
    content: string;
    folderId?: string | null;
    visibility?: KnowledgeVisibility;
    includeInPrompt?: boolean;
    description?: string | null;
  },
) {
  const company = await loadCompanyById(
    ctx.db,
    access.companyId,
    ctx.encryptionKey,
  );
  const prepared = prepareMarkdownDocument(company, {
    name: input.name,
    content: input.content,
    visibility: input.visibility,
    includeInPrompt: input.includeInPrompt,
  });
  const { buffer, ...metadata } = prepared;
  const folderId = input.folderId ?? null;
  const storagePath = knowledgeStoragePath(company.id, metadata.name);
  await ctx.storage.upload(storagePath, buffer, metadata.mimeType);

  try {
    return await withKnowledgeLock(ctx, company.id, async (tx) => {
      const folders = await loadFolders(tx, company.id);
      assertFolder(folders, folderId);
      await assertFileNameFree(tx, folders, {
        companyId: company.id,
        folderId,
        nameKey: metadata.nameKey,
      });
      if (metadata.includeInPrompt) {
        await assertFitsCompanyTotal(tx, company, metadata.charCount, null);
      }
      const saved = await tx.knowledgeFile.create({
        data: {
          companyId: company.id,
          folderId,
          uploadedById: access.operatorId,
          ...metadata,
          storagePath,
          description: input.description?.trim() || null,
        },
        include: { uploadedBy: { select: { email: true } } },
      });
      return { file: toKnowledgeFileDto(saved) };
    });
  } catch (error) {
    await ctx.storage.remove([storagePath]).catch(() => undefined);
    throw error;
  }
}
