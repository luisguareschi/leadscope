import { loadCompanyById } from "../../companies/load-company.js";
import type { AppContext } from "../../context.js";
import type { CompanyAccess } from "../../http/company-access.js";
import { matchesContainer } from "../../integrations/knowledge/formats.js";
import { HttpError } from "../../lib/http-error.js";
import { toKnowledgeFileDto } from "./knowledge-dto.js";
import {
  assertFileNameFree,
  assertFolder,
  loadFolders,
  withKnowledgeLock,
} from "./knowledge-folders.js";
import {
  assertFitsCompanyTotal,
  MIME_BY_FORMAT,
  prepareKnowledgeFile,
  type KnowledgeVisibility,
  type UploadedFile,
} from "./prepare-upload.js";
import {
  type CreatableSpreadsheetFormat,
  spreadsheetDocumentName,
  xlsxBufferToDelimitedBuffer,
} from "./spreadsheet-codec.js";
import { knowledgeStoragePath } from "./upload-knowledge-file.service.js";

/** Creates a new Excel (.xlsx) or CSV (.csv) file directly in Conocimiento without overwriting existing files. */
export async function createKnowledgeSpreadsheet(
  ctx: AppContext,
  access: CompanyAccess,
  input: {
    name: string;
    format: CreatableSpreadsheetFormat;
    folderId?: string | null;
    visibility?: KnowledgeVisibility;
    includeInPrompt?: boolean;
    description?: string | null;
  },
  file: UploadedFile | undefined,
) {
  const name = spreadsheetDocumentName(input.name, input.format);
  if (!file) {
    throw new HttpError(400, "Elige un archivo para subir.", "missing_file");
  }
  if (!matchesContainer("xlsx", file.buffer)) {
    throw new HttpError(
      422,
      "El archivo está dañado o no coincide con su extensión.",
      "corrupt_file",
    );
  }

  const company = await loadCompanyById(
    ctx.db,
    access.companyId,
    ctx.encryptionKey,
  );
  if (file.size > company.config.knowledge.maxFileBytes) {
    throw new HttpError(
      413,
      `El archivo supera el máximo de ${Math.round((company.config.knowledge.maxFileBytes / (1024 * 1024)) * 10) / 10} MB.`,
      "file_too_large",
    );
  }

  let targetFile: UploadedFile;
  if (input.format === "xlsx") {
    targetFile = {
      originalname: name,
      mimetype: MIME_BY_FORMAT.xlsx,
      buffer: file.buffer,
      size: file.buffer.length,
    };
  } else {
    const delimitedBuffer = xlsxBufferToDelimitedBuffer(file.buffer, ",");
    targetFile = {
      originalname: name,
      mimetype: MIME_BY_FORMAT.csv,
      buffer: delimitedBuffer,
      size: delimitedBuffer.length,
    };
  }

  const prepared = await prepareKnowledgeFile(
    company,
    targetFile,
    input.visibility,
    { includeInPrompt: input.includeInPrompt },
  );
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
