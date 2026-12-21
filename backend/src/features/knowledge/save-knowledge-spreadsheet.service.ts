import { loadCompanyById } from "../../companies/load-company.js";
import type { AppContext } from "../../context.js";
import type { CompanyAccess } from "../../http/company-access.js";
import { decodeText } from "../../integrations/knowledge/extract-text.js";
import { matchesContainer } from "../../integrations/knowledge/formats.js";
import { removeStorageIfUnreferenced } from "../../integrations/storage/cleanup.js";
import { badRequest, HttpError, notFound } from "../../lib/http-error.js";
import { toKnowledgeFileDto } from "./knowledge-dto.js";
import { withKnowledgeLock } from "./knowledge-folders.js";
import {
  assertFitsCompanyTotal,
  assertFitsFileCharLimit,
  MIME_BY_FORMAT,
  prepareKnowledgeFile,
  type KnowledgeVisibility,
  type UploadedFile,
} from "./prepare-upload.js";
import {
  detectCsvDelimiter,
  spreadsheetEditMode,
  xlsxBufferToDelimitedBuffer,
} from "./spreadsheet-codec.js";
import { knowledgeStoragePath } from "./upload-knowledge-file.service.js";

const NOT_EDITABLE_MESSAGE =
  "Solo se pueden editar directamente archivos Excel (.xlsx) y CSV/TSV.";

/** Saves inline edits to an existing `.xlsx`, `.csv`, or `.tsv` knowledge file. */
export async function saveKnowledgeSpreadsheet(
  ctx: AppContext,
  access: CompanyAccess,
  fileId: string,
  file: UploadedFile | undefined,
) {
  const found = await ctx.db.knowledgeFile.findFirst({
    where: { id: fileId, companyId: access.companyId },
  });
  if (!found) throw notFound("Archivo no encontrado");

  const mode = spreadsheetEditMode(found.format, found.name);
  if (mode !== "xlsx-editable" && mode !== "csv-editable") {
    throw badRequest(NOT_EDITABLE_MESSAGE, "spreadsheet_not_editable");
  }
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
  if (mode === "xlsx-editable") {
    targetFile = {
      originalname: found.name,
      mimetype: MIME_BY_FORMAT.xlsx,
      buffer: file.buffer,
      size: file.buffer.length,
    };
  } else {
    let rawOriginal = found.text;
    if (!found.name.toLowerCase().endsWith(".tsv") && found.storagePath) {
      try {
        const stored = await ctx.storage.download(found.storagePath);
        rawOriginal = decodeText(stored.data);
      } catch {
        rawOriginal = found.text;
      }
    }
    const delimiter = detectCsvDelimiter(found.name, rawOriginal);
    const delimitedBuffer = xlsxBufferToDelimitedBuffer(file.buffer, delimiter);
    targetFile = {
      originalname: found.name,
      mimetype: MIME_BY_FORMAT.csv,
      buffer: delimitedBuffer,
      size: delimitedBuffer.length,
    };
  }

  const prepared = await prepareKnowledgeFile(
    company,
    targetFile,
    found.visibility as KnowledgeVisibility,
    { includeInPrompt: found.includeInPrompt },
  );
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
      const currentMode = spreadsheetEditMode(current.format, current.name);
      if (
        currentMode !== mode ||
        current.name.toLowerCase().endsWith(".tsv") !==
          found.name.toLowerCase().endsWith(".tsv")
      ) {
        throw badRequest(NOT_EDITABLE_MESSAGE, "spreadsheet_not_editable");
      }
      if (current.visibility === "internal" && metadata.charCount === 0) {
        throw new HttpError(422, "El archivo no tiene texto.", "empty_text");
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
      oldStoragePath = current.storagePath ?? null;
      const saved = await tx.knowledgeFile.update({
        where: { id: current.id },
        data: {
          uploadedById: access.operatorId,
          sizeBytes: metadata.sizeBytes,
          sha256: metadata.sha256,
          text: metadata.text,
          charCount: metadata.charCount,
          mimeType: metadata.mimeType,
          storagePath,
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
