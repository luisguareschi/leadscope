import * as XLSX from "xlsx";
import { decodeText } from "../../integrations/knowledge/extract-text.js";
import { matchesContainer } from "../../integrations/knowledge/formats.js";
import { badRequest, HttpError } from "../../lib/http-error.js";
import { cleanName, MAX_FILE_NAME } from "./knowledge-folders.js";

export type SpreadsheetEditMode = "xlsx-editable" | "csv-editable" | "readonly";
export type CreatableSpreadsheetFormat = "xlsx" | "csv";
export type CsvDelimiter = "," | ";" | "\t";

/** Validates and normalizes the filename for a newly created `.xlsx` or `.csv` file. */
export function spreadsheetDocumentName(
  raw: string,
  format: CreatableSpreadsheetFormat,
): string {
  const label = format === "xlsx" ? "la hoja de cálculo" : "el archivo CSV";
  const extension = `.${format}`;
  const name = cleanName(raw, MAX_FILE_NAME, label);
  if (name.toLowerCase().endsWith(extension)) {
    if (!name.slice(0, -extension.length).trim()) {
      throw badRequest(`Escribe un nombre para ${label}.`, "invalid_name");
    }
    return name;
  }
  const withExtension = `${name}${extension}`;
  if (withExtension.length > MAX_FILE_NAME) {
    throw badRequest(
      `El nombre puede tener hasta ${MAX_FILE_NAME} caracteres.`,
      "invalid_name",
    );
  }
  return withExtension;
}

const MAX_DETECTION_LINES = 10;
const EXCEL_INVALID_SHEET_CHARS = /[:\\/?*[\]]/g;

/**
 * Determines how a knowledge file can be viewed or edited in the spreadsheet workspace,
 * or `null` when the file is not a spreadsheet.
 */
export function spreadsheetEditMode(
  format: string,
  fileName: string,
): SpreadsheetEditMode | null {
  switch (format) {
    case "xlsx":
      return fileName.toLowerCase().endsWith(".xlsm")
        ? "readonly"
        : "xlsx-editable";
    case "csv":
      return "csv-editable";
    case "xls":
    case "ods":
      return "readonly";
    default:
      return null;
  }
}

/**
 * Detects the field delimiter of a CSV/TSV file: `\t` for `.tsv`, otherwise inspects
 * the first non-empty logical lines outside quoted strings to distinguish `;` vs `,`.
 */
export function detectCsvDelimiter(
  fileName: string,
  rawText: string,
): CsvDelimiter {
  if (fileName.toLowerCase().endsWith(".tsv")) return "\t";

  const normalized = rawText.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

  const commaCounts: number[] = [];
  const semicolonCounts: number[] = [];

  let inQuotes = false;
  let atFieldStart = true;
  let hasContent = false;
  let commas = 0;
  let semicolons = 0;

  const flushLine = () => {
    if (hasContent) {
      commaCounts.push(commas);
      semicolonCounts.push(semicolons);
    }
    hasContent = false;
    commas = 0;
    semicolons = 0;
    atFieldStart = true;
  };

  for (
    let i = 0;
    i < normalized.length && commaCounts.length < MAX_DETECTION_LINES;
    i++
  ) {
    const ch = normalized[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          i++;
        } else {
          inQuotes = false;
        }
      }
      if (ch !== " " && ch !== "\t" && ch !== "\n") hasContent = true;
      continue;
    }

    if (ch === '"' && atFieldStart) {
      inQuotes = true;
      atFieldStart = false;
      hasContent = true;
    } else if (ch === ",") {
      commas++;
      atFieldStart = true;
      hasContent = true;
    } else if (ch === ";") {
      semicolons++;
      atFieldStart = true;
      hasContent = true;
    } else if (ch === "\n") {
      flushLine();
    } else {
      if (ch !== " " && ch !== "\t") hasContent = true;
      atFieldStart = false;
    }
  }
  if (commaCounts.length < MAX_DETECTION_LINES) {
    flushLine();
  }

  const semicolonTotal = semicolonCounts.reduce((acc, n) => acc + n, 0);
  const commaTotal = commaCounts.reduce((acc, n) => acc + n, 0);
  if (semicolonTotal === 0) return ",";
  if (commaTotal === 0) return ";";

  const isConsistent = (counts: number[]) =>
    counts.length >= 2 &&
    counts[0]! > 0 &&
    counts.every((count) => count === counts[0]);

  const semicolonConsistent = isConsistent(semicolonCounts);
  const commaConsistent = isConsistent(commaCounts);
  if (semicolonConsistent && !commaConsistent) return ";";
  if (commaConsistent && !semicolonConsistent) return ",";

  const semicolonLines = semicolonCounts.filter((n) => n > 0).length;
  const commaLines = commaCounts.filter((n) => n > 0).length;
  if (semicolonLines !== commaLines) {
    return semicolonLines > commaLines ? ";" : ",";
  }

  return semicolonTotal > commaTotal ? ";" : ",";
}

/** RFC 4180-compatible delimited text parser that preserves string values, spaces, and newlines. */
function parseDelimitedRows(
  rawText: string,
  delimiter: CsvDelimiter,
): string[][] {
  const text = rawText.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (text.length === 0) return [];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

function sheetNameFromFileName(fileName: string): string {
  const stem = fileName.replace(/\.[^.]+$/, "");
  const cleaned = stem
    .replace(EXCEL_INVALID_SHEET_CHARS, " ")
    .trim()
    .slice(0, 31)
    .replace(/^['\s]+|['\s]+$/g, "");
  return cleaned || "Hoja1";
}

function escapeDelimitedField(value: string, delimiter: CsvDelimiter): string {
  if (
    value.includes(delimiter) ||
    value.includes('"') ||
    value.includes("\n") ||
    value.includes("\r")
  ) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Returns a workbook buffer readable by `@extend-ai/react-xlsx`:
 * - `xlsx` (including `.xlsm`) and `xls`: returned unchanged (lossless).
 * - `csv` (including `.tsv`): decoded and converted to an `.xlsx` workbook preserving strings.
 * - `ods`: converted to an `.xlsx` workbook via SheetJS.
 */
export function toWorkbookXlsxBuffer(
  format: string,
  fileName: string,
  data: Buffer,
): Buffer {
  if (format === "xlsx" || format === "xls") {
    return data;
  }

  if (format === "csv") {
    try {
      const rawText = decodeText(data);
      const delimiter = detectCsvDelimiter(fileName, rawText);
      const rows = parseDelimitedRows(rawText, delimiter);
      const workbook = XLSX.utils.book_new();
      const worksheet = XLSX.utils.aoa_to_sheet(rows);
      for (const [address, cell] of Object.entries(worksheet)) {
        if (address.startsWith("!")) continue;
        if (
          cell &&
          typeof cell === "object" &&
          (cell as XLSX.CellObject).t === "s"
        ) {
          (cell as XLSX.CellObject).z = "@";
        }
      }
      const colWidths: number[] = [];
      for (const row of rows.slice(0, 200)) {
        for (let c = 0; c < row.length; c++) {
          const firstLine = (row[c] ?? "").split("\n")[0] ?? "";
          if (firstLine.length > (colWidths[c] ?? 0)) {
            colWidths[c] = firstLine.length;
          }
        }
      }
      if (colWidths.length > 0) {
        worksheet["!cols"] = colWidths.map((len) => ({
          wch: Math.min(42, Math.max(10, len + 2)),
        }));
      }
      XLSX.utils.book_append_sheet(
        workbook,
        worksheet,
        sheetNameFromFileName(fileName),
      );
      return Buffer.from(
        XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer,
      );
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(
        422,
        "No pudimos leer el archivo CSV para abrirlo como hoja de cálculo.",
        "corrupt_file",
      );
    }
  }

  if (format === "ods") {
    if (!matchesContainer("ods", data)) {
      throw new HttpError(
        422,
        "El archivo está dañado o no coincide con su extensión.",
        "corrupt_file",
      );
    }
    try {
      const workbook = XLSX.read(data, { type: "buffer" });
      if (workbook.SheetNames.length === 0) {
        throw new Error("Empty workbook");
      }
      return Buffer.from(
        XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer,
      );
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(
        422,
        "No pudimos leer el archivo ODS para abrirlo como hoja de cálculo.",
        "corrupt_file",
      );
    }
  }

  throw new HttpError(
    422,
    "No pudimos abrir este archivo como hoja de cálculo.",
    "corrupt_file",
  );
}

/**
 * Serializes the first worksheet of an `.xlsx` buffer to UTF-8 CSV/TSV using `delimiter`,
 * omitting completely empty trailing rows and columns.
 */
export function xlsxBufferToDelimitedBuffer(
  xlsxData: Buffer,
  delimiter: CsvDelimiter,
): Buffer {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(xlsxData, { type: "buffer", cellDates: false });
  } catch {
    throw new HttpError(
      422,
      "El archivo está dañado o no es un Excel válido.",
      "corrupt_file",
    );
  }

  const firstSheetName = workbook.SheetNames[0];
  const sheet = firstSheetName ? workbook.Sheets[firstSheetName] : undefined;
  if (!sheet) {
    throw new HttpError(
      422,
      "La hoja de cálculo no contiene ninguna hoja válida.",
      "corrupt_file",
    );
  }

  const ref = sheet["!ref"];
  const range = ref
    ? { s: { r: 0, c: 0 }, e: XLSX.utils.decode_range(ref).e }
    : undefined;

  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: "",
    blankrows: true,
    ...(range ? { range } : {}),
  });

  const stringRows = rawRows.map((row) =>
    row.map((cell) => String(cell ?? "")),
  );

  let lastRow = -1;
  let lastCol = -1;
  for (let r = 0; r < stringRows.length; r++) {
    const row = stringRows[r]!;
    for (let c = 0; c < row.length; c++) {
      if (row[c] !== "") {
        lastRow = r;
        if (c > lastCol) lastCol = c;
      }
    }
  }

  if (lastRow < 0 || lastCol < 0) {
    return Buffer.from("", "utf8");
  }

  const lines: string[] = [];
  for (let r = 0; r <= lastRow; r++) {
    const row = stringRows[r]!;
    const cells: string[] = [];
    for (let c = 0; c <= lastCol; c++) {
      cells.push(escapeDelimitedField(row[c] ?? "", delimiter));
    }
    lines.push(cells.join(delimiter));
  }

  return Buffer.from(lines.join("\n"), "utf8");
}
