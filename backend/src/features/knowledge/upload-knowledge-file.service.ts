import { randomUUID } from "node:crypto";
import { loadCompanyById } from "../../companies/load-company.js";
import type { AppContext } from "../../context.js";
import type { CompanyAccess } from "../../http/company-access.js";
import { isMediaOnlyFormat } from "../../integrations/knowledge/formats.js";
import { removeStorageIfUnreferenced } from "../../integrations/storage/cleanup.js";
import { HttpError } from "../../lib/http-error.js";
import { toKnowledgeFileDto } from "./knowledge-dto.js";
import {
  assertFolder,
  loadFolders,
  withKnowledgeLock,
} from "./knowledge-folders.js";
import {
  assertFitsCompanyTotal,
  assertFitsFileCharLimit,
  cleanFilename,
  prepareKnowledgeFile,
  type KnowledgeVisibility,
  type UploadedFile,
} from "./prepare-upload.js";

export function knowledgeStoragePath(companyId: string, name: string): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "file";
  return `${companyId}/knowledge/${randomUUID()}-${safe}`;
}

/**
 * Stores an uploaded file's text and binary (in Supabase Storage) in a folder (null is the root).
 * A file with the same name (any case) in that folder replaces the previous version.
 */
export async function uploadKnowledgeFile(
  ctx: AppContext,
  access: CompanyAccess,
  folderId: string | null,
  file: UploadedFile | undefined,
  options: {
    visibility?: KnowledgeVisibility;
    includeInPrompt?: boolean;
    description?: string | null;
  } = {},
) {
  const company = await loadCompanyById(
    ctx.db,
    access.companyId,
    ctx.encryptionKey,
  );
  // Look up an existing file with the same name so replacing a public attach-only file
  // skips per-file prompt limits before locking (re-checked inside the lock).
  const preExisting = file
    ? await ctx.db.knowledgeFile.findFirst({
        where: {
          companyId: company.id,
          folderId,
          nameKey: cleanFilename(file.originalname).toLowerCase(),
        },
        select: { visibility: true, includeInPrompt: true },
      })
    : null;
  const effectiveVisibility = preExisting
    ? preExisting.visibility
    : options.visibility;
  const effectiveIncludeInPrompt = preExisting
    ? preExisting.visibility === "internal"
      ? options.visibility !== "public" && options.includeInPrompt === false
        ? false
        : true
      : preExisting.includeInPrompt
    : options.includeInPrompt;
  const prepared = await prepareKnowledgeFile(
    company,
    file,
    effectiveVisibility,
    { includeInPrompt: effectiveIncludeInPrompt },
  );
  const { buffer, ...metadata } = prepared;
  const storagePath = knowledgeStoragePath(company.id, metadata.name);
  await ctx.storage.upload(storagePath, buffer, metadata.mimeType);

  let oldStoragePath: string | null = null;
  try {
    const result = await withKnowledgeLock(ctx, company.id, async (tx) => {
      assertFolder(await loadFolders(tx, company.id), folderId);
      const existing = await tx.knowledgeFile.findFirst({
        where: { companyId: company.id, folderId, nameKey: metadata.nameKey },
      });
      oldStoragePath = existing?.storagePath ?? null;
      const description =
        options.description !== undefined
          ? options.description?.trim() || null
          : (existing?.description ?? null);
      const mediaOnly = isMediaOnlyFormat(metadata.format);
      // Preserve an existing file's visibility when replacing by name so dropping an updated
      // internal file while the Público tab is active never silently exposes it to leads.
      const visibility = existing
        ? mediaOnly
          ? "public"
          : existing.visibility
        : metadata.visibility;
      if (
        visibility === "internal" &&
        options.visibility !== "public" &&
        options.includeInPrompt === false
      ) {
        throw new HttpError(
          422,
          "Solo los archivos públicos pueden excluirse del conocimiento (solo adjuntable).",
          "include_in_prompt_requires_public",
        );
      }
      // Preserve an existing file's `includeInPrompt` when replacing by name so dropping a new
      // version while another upload tab (Público vs Solo adjuntable) is active never silently
      // mutates whether the file enters <knowledge> or fails with a char-limit error.
      const includeInPrompt = mediaOnly
        ? false
        : visibility === "internal"
          ? true
          : existing
            ? existing.includeInPrompt
            : metadata.includeInPrompt;
      if (visibility === "internal" && metadata.charCount === 0) {
        throw new HttpError(
          422,
          "No encontramos texto en este archivo. Si es un PDF escaneado, sube una versión con texto o cámbialo a público primero.",
          "empty_text",
        );
      }
      if (includeInPrompt) {
        assertFitsFileCharLimit(company, metadata.charCount);
        await assertFitsCompanyTotal(
          tx,
          company,
          metadata.charCount,
          existing?.id ?? null,
        );
      }
      const data = {
        uploadedById: access.operatorId,
        ...metadata,
        visibility,
        includeInPrompt,
        storagePath,
        description,
      };
      const saved = existing
        ? await tx.knowledgeFile.update({
            where: { id: existing.id },
            data,
            include: { uploadedBy: { select: { email: true } } },
          })
        : await tx.knowledgeFile.create({
            data: { companyId: company.id, folderId, ...data },
            include: { uploadedBy: { select: { email: true } } },
          });
      return { file: toKnowledgeFileDto(saved), replaced: existing !== null };
    });
    if (oldStoragePath) {
      await removeStorageIfUnreferenced(ctx, [oldStoragePath]);
    }
    return result;
  } catch (error) {
    await ctx.storage.remove([storagePath]).catch(() => undefined);
    throw error;
  }
}
