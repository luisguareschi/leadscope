import type { LoadedCompany } from "../../companies/load-company.js";
import {
  extractKnowledgeText,
  KnowledgeExtractionError,
} from "../../integrations/knowledge/extract-text.js";
import {
  formatFromFilename,
  isMediaOnlyFormat,
  matchesContainer,
  type KnowledgeFormat,
} from "../../integrations/knowledge/formats.js";
import { sha256Hex } from "../../lib/crypto.js";
import { HttpError } from "../../lib/http-error.js";
import type { KnowledgeTx } from "./knowledge-folders.js";
import {
  MAX_IMAGE_INPUT_PIXELS,
  MAX_IMAGE_UPLOAD_BYTES,
  MAX_WHATSAPP_IMAGE_BYTES,
  normalizeImageForWhatsApp,
  WhatsAppImageError,
} from "./whatsapp-image.js";

export {
  MAX_IMAGE_INPUT_PIXELS,
  MAX_IMAGE_UPLOAD_BYTES,
  MAX_WHATSAPP_IMAGE_BYTES,
};

export type KnowledgeVisibility = "internal" | "public";

export type UploadedFile = {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
};

export type PreparedKnowledgeFile = {
  name: string;
  nameKey: string;
  format: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  text: string;
  charCount: number;
  visibility: KnowledgeVisibility;
  includeInPrompt: boolean;
  buffer: Buffer;
};

const formatNumber = (value: number) =>
  new Intl.NumberFormat("es").format(value);
const megabytes = (bytes: number) =>
  `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;

/**
 * Formats allowed as direct manual attachments from the panel composer. Excludes active/scriptable
 * formats such as HTML and SVG.
 */
const MANUAL_ATTACHMENT_FORMATS = new Set<KnowledgeFormat>([
  "pdf",
  "jpg",
  "png",
  "webp",
  "docx",
  "doc",
  "odt",
  "pptx",
  "xlsx",
  "xls",
  "ods",
  "csv",
  "txt",
  "md",
]);

export const MIME_BY_FORMAT: Record<KnowledgeFormat, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  odt: "application/vnd.oasis.opendocument.text",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv",
  txt: "text/plain",
  md: "text/markdown",
  html: "text/html",
  json: "application/json",
};

export function toImageHttpError(error: WhatsAppImageError): HttpError {
  return new HttpError(
    error.code === "image_too_large" ? 413 : 422,
    error.message,
    error.code,
  );
}

/** Validates a direct file uploaded from the panel composer (extension allowlist + magic bytes). */
export function validateManualAttachment(file: UploadedFile): {
  fileName: string;
  format: KnowledgeFormat;
  mimeType: string;
} {
  const fileName = cleanFilename(file.originalname);
  const format = formatFromFilename(fileName);
  if (!format || !MANUAL_ATTACHMENT_FORMATS.has(format)) {
    throw new HttpError(
      415,
      "Formato de archivo no compatible para envío. Usa PDF, JPG, PNG, WebP, Word, Excel, PowerPoint, CSV o texto.",
      "unsupported_format",
    );
  }
  if (file.buffer.length === 0 || !matchesContainer(format, file.buffer)) {
    throw new HttpError(
      422,
      "El archivo está dañado o no coincide con su extensión.",
      "corrupt_file",
    );
  }
  return {
    fileName,
    format,
    mimeType: MIME_BY_FORMAT[format],
  };
}

export function cleanFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? raw;
  return (
    base
      // eslint-disable-next-line no-control-regex -- drop ASCII control characters from filenames
      .replace(/[\u0000-\u001f]/g, "")
      .trim()
      .slice(0, 200) || "archivo"
  );
}

/** Rejects a file whose extracted text exceeds the company's per-file prompt limit. */
export function assertFitsFileCharLimit(
  company: LoadedCompany,
  charCount: number,
): void {
  const limit = company.config.knowledge.maxCharsPerFile;
  if (charCount > limit) {
    throw new HttpError(
      422,
      `El archivo tiene ${formatNumber(charCount)} caracteres de texto y el máximo por archivo es ${formatNumber(limit)}. Divídelo o quita lo que el asistente no necesita.`,
      "file_text_too_long",
    );
  }
}

/** Extracts text (if applicable) and checks limits. Images automatically become `public`. */
export async function prepareKnowledgeFile(
  company: LoadedCompany,
  file: UploadedFile | undefined,
  requestedVisibility?: KnowledgeVisibility,
  options: { includeInPrompt?: boolean } = {},
): Promise<PreparedKnowledgeFile> {
  if (!file)
    throw new HttpError(400, "Elige un archivo para subir.", "missing_file");
  const limits = company.config.knowledge;
  if (file.size > limits.maxFileBytes) {
    throw new HttpError(
      413,
      `El archivo supera el máximo de ${megabytes(limits.maxFileBytes)}.`,
      "file_too_large",
    );
  }
  const name = cleanFilename(file.originalname);
  const detected = formatFromFilename(name);
  const mediaOnly = detected ? isMediaOnlyFormat(detected) : false;
  if (mediaOnly && requestedVisibility === "internal") {
    throw new HttpError(
      422,
      "Las imágenes no tienen texto para el conocimiento interno; súbelas como archivos públicos para enviar a leads.",
      "media_requires_public",
    );
  }
  const visibility: KnowledgeVisibility = mediaOnly
    ? "public"
    : (requestedVisibility ?? "internal");
  if (visibility === "internal" && options.includeInPrompt === false) {
    throw new HttpError(
      422,
      "Solo los archivos públicos pueden excluirse del conocimiento (solo adjuntable).",
      "include_in_prompt_requires_public",
    );
  }
  const includeInPrompt = mediaOnly
    ? false
    : visibility === "internal"
      ? true
      : (options.includeInPrompt ?? true);

  let extracted;
  try {
    extracted = await extractKnowledgeText(name, file.buffer, {
      allowEmptyText: visibility === "public" || !includeInPrompt,
    });
  } catch (error) {
    if (error instanceof KnowledgeExtractionError) {
      throw new HttpError(
        error.code === "unsupported_format" ? 415 : 422,
        error.message,
        error.code,
      );
    }
    throw error;
  }
  if (includeInPrompt) {
    assertFitsFileCharLimit(company, extracted.text.length);
  }
  let finalName = name;
  let format = extracted.format;
  let mimeType =
    MIME_BY_FORMAT[extracted.format as KnowledgeFormat] ??
    "application/octet-stream";
  let buffer = file.buffer;
  if (mediaOnly) {
    try {
      const normalized = await normalizeImageForWhatsApp({
        data: file.buffer,
        mimeType,
        fileName: name,
      });
      finalName = normalized.fileName;
      buffer = normalized.data;
      mimeType = normalized.mimeType;
      format = normalized.mimeType === "image/png" ? "png" : "jpg";
    } catch (error) {
      if (error instanceof WhatsAppImageError) {
        throw toImageHttpError(error);
      }
      throw error;
    }
  }
  return {
    name: finalName,
    nameKey: finalName.toLowerCase(),
    format,
    mimeType,
    sizeBytes: buffer.length,
    sha256: sha256Hex(buffer),
    text: extracted.text,
    charCount: extracted.text.length,
    visibility,
    includeInPrompt,
    buffer,
  };
}

/** Rejects the upload if all prompt-included files together would no longer fit in the prompt. */
export async function assertFitsCompanyTotal(
  tx: KnowledgeTx,
  company: LoadedCompany,
  charCount: number,
  replacingId: string | null,
): Promise<void> {
  if (charCount === 0) return;
  const others = await tx.knowledgeFile.aggregate({
    where: {
      companyId: company.id,
      includeInPrompt: true,
      ...(replacingId ? { NOT: { id: replacingId } } : {}),
    },
    _sum: { charCount: true },
  });
  const used = others._sum.charCount ?? 0;
  const limit = company.config.knowledge.maxCharsTotal;
  if (used + charCount > limit) {
    throw new HttpError(
      422,
      `Con este archivo el conocimiento llegaría a ${formatNumber(used + charCount)} caracteres y el máximo es ${formatNumber(limit)}. Borra o acorta otros archivos primero.`,
      "company_text_limit",
    );
  }
}
