import type { LoadedCompany } from "../../companies/load-company.js";
import { normalizeText } from "../../integrations/knowledge/extract-text.js";
import { sha256Hex } from "../../lib/crypto.js";
import { badRequest, HttpError } from "../../lib/http-error.js";
import { cleanName, MAX_FILE_NAME } from "./knowledge-folders.js";
import {
  assertFitsFileCharLimit,
  type KnowledgeVisibility,
  type PreparedKnowledgeFile,
} from "./prepare-upload.js";

const megabytes = (bytes: number) =>
  `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;

export function markdownDocumentName(raw: string): string {
  const name = cleanName(raw, MAX_FILE_NAME, "el documento");
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot).toLowerCase() : "";
  if (ext === ".md" || ext === ".markdown") {
    return name;
  }
  const withExtension = `${name}.md`;
  if (withExtension.length > MAX_FILE_NAME) {
    throw badRequest(
      `El nombre puede tener hasta ${MAX_FILE_NAME} caracteres.`,
      "invalid_name",
    );
  }
  return withExtension;
}

export function prepareMarkdownDocument(
  company: LoadedCompany,
  input: {
    name: string;
    content: string;
    visibility?: KnowledgeVisibility;
    includeInPrompt?: boolean;
  },
): PreparedKnowledgeFile {
  const name = markdownDocumentName(input.name);
  const visibility: KnowledgeVisibility = input.visibility ?? "internal";
  if (visibility === "internal" && input.includeInPrompt === false) {
    throw new HttpError(
      422,
      "Solo los archivos públicos pueden excluirse del conocimiento (solo adjuntable).",
      "include_in_prompt_requires_public",
    );
  }
  const includeInPrompt =
    visibility === "internal" ? true : (input.includeInPrompt ?? true);
  const text = normalizeText(input.content);
  if (!text) {
    throw new HttpError(
      422,
      "Escribe contenido para el documento.",
      "empty_text",
    );
  }
  const buffer = Buffer.from(text, "utf8");
  const limits = company.config.knowledge;
  if (buffer.length > limits.maxFileBytes) {
    throw new HttpError(
      413,
      `El archivo supera el máximo de ${megabytes(limits.maxFileBytes)}.`,
      "file_too_large",
    );
  }
  if (includeInPrompt) {
    assertFitsFileCharLimit(company, text.length);
  }
  return {
    name,
    nameKey: name.toLowerCase(),
    format: "md",
    mimeType: "text/markdown",
    sizeBytes: buffer.length,
    sha256: sha256Hex(buffer),
    text,
    charCount: text.length,
    visibility,
    includeInPrompt,
    buffer,
  };
}
