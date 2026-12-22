import type { Response as SuperagentResponse } from "superagent";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { createApp } from "../../src/app.js";
import { MIME_BY_FORMAT } from "../../src/features/knowledge/prepare-upload.js";
import {
  detectCsvDelimiter,
  spreadsheetDocumentName,
  spreadsheetEditMode,
} from "../../src/features/knowledge/spreadsheet-codec.js";
import type { FakeFileStorage } from "../../src/integrations/storage/storage.js";
import {
  makeDocx,
  makePdf,
  makeSpreadsheet,
} from "../support/file-fixtures.js";
import {
  createCompany,
  createTestContext,
  resetDb,
  testDb,
  type TestContext,
} from "../support/harness.js";

const db = testDb();
let ctx: TestContext;
let app: ReturnType<typeof createApp>;
let companyId: string;
let otherCompanyId: string;
let foreignFolderId: string;
let foreignXlsxFileId: string;
const auth = { Authorization: "Bearer dev:operador@test.com" };
const limits = {
  maxFileBytes: 200_000,
  maxCharsPerFile: 400,
  maxCharsTotal: 600,
};

function binaryParser(
  res: SuperagentResponse,
  callback: (err: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on("data", (chunk: Buffer | string) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  });
  res.on("end", () => callback(null, Buffer.concat(chunks)));
  res.on("error", (err) => callback(err, Buffer.alloc(0)));
}

function readFirstSheetRows(xlsxBuffer: Buffer): string[][] {
  const workbook = XLSX.read(xlsxBuffer, { type: "buffer", cellDates: false });
  const sheetName = workbook.SheetNames[0];
  expect(sheetName).toBeTruthy();
  const sheet = workbook.Sheets[sheetName!]!;
  return XLSX.utils
    .sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: true,
    })
    .map((row) => row.map((cell) => String(cell ?? "")));
}

function makeEmptyXlsx(): Buffer {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([]), "Hoja1");
  return Buffer.from(
    XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer,
  );
}

function makeSparseXlsx(): Buffer {
  const workbook = XLSX.utils.book_new();
  const sheet: XLSX.WorkSheet = {
    B2: { t: "s", v: "B2" },
    C2: { t: "s", v: "C2" },
    B3: { t: "s", v: "B3" },
    C3: { t: "s", v: "C3" },
    "!ref": "B2:C3",
  };
  XLSX.utils.book_append_sheet(workbook, sheet, "Hoja1");
  return Buffer.from(
    XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer,
  );
}

function makeRichMultiSheetXlsx(): Buffer {
  const workbook = XLSX.utils.book_new();
  const preciosSheet: XLSX.WorkSheet = {
    A1: { t: "s", v: "Unidad" },
    B1: { t: "s", v: "Base" },
    C1: { t: "s", v: "Total" },
    A2: { t: "s", v: "101" },
    B2: { t: "n", v: 100, z: "#,##0" },
    C2: { t: "n", v: 120, f: "B2*1.2", z: "#,##0" },
    "!ref": "A1:C2",
  };
  const notasSheet = XLSX.utils.aoa_to_sheet([
    ["Campo", "Valor"],
    ["Moneda", "USD"],
  ]);
  XLSX.utils.book_append_sheet(workbook, preciosSheet, "Precios");
  XLSX.utils.book_append_sheet(workbook, notasSheet, "Notas");
  return Buffer.from(
    XLSX.write(workbook, {
      type: "buffer",
      bookType: "xlsx",
      cellStyles: true,
    }) as Buffer,
  );
}

beforeEach(async () => {
  await resetDb();
  companyId = (
    await createCompany(db, {
      slug: "altamira",
      config: { knowledge: limits },
    })
  ).id;
  otherCompanyId = (await createCompany(db, { slug: "otra" })).id;
  await db.operator.create({
    data: { email: "operador@test.com", companyId },
  });
  ctx = createTestContext();
  foreignFolderId = (
    await db.knowledgeFolder.create({
      data: { companyId: otherCompanyId, name: "Ajena", nameKey: "ajena" },
    })
  ).id;
  const foreignBytes = makeSpreadsheet([["Ajeno", "100"]], "xlsx");
  const foreignStoragePath = `${otherCompanyId}/knowledge/ajeno.xlsx`;
  await ctx.storage.upload(
    foreignStoragePath,
    foreignBytes,
    MIME_BY_FORMAT.xlsx,
  );
  foreignXlsxFileId = (
    await db.knowledgeFile.create({
      data: {
        companyId: otherCompanyId,
        name: "ajeno.xlsx",
        nameKey: "ajeno.xlsx",
        format: "xlsx",
        mimeType: MIME_BY_FORMAT.xlsx,
        sizeBytes: foreignBytes.length,
        sha256: "x",
        text: "## Hoja: Precios\nAjeno,100",
        charCount: 26,
        storagePath: foreignStoragePath,
      },
    })
  ).id;
  app = createApp(ctx);
});

const upload = (
  name: string,
  data: Buffer,
  fields?: {
    folderId?: string;
    visibility?: "internal" | "public";
    includeInPrompt?: boolean;
    description?: string;
  },
) => {
  const req = request(app).post("/internal/knowledge/files").set(auth);
  if (fields?.folderId) req.field("folderId", fields.folderId);
  if (fields?.visibility) req.field("visibility", fields.visibility);
  if (fields?.includeInPrompt !== undefined) {
    req.field("includeInPrompt", String(fields.includeInPrompt));
  }
  if (fields?.description) req.field("description", fields.description);
  return req.attach("file", data, name);
};

const createFolder = (name: string) =>
  request(app).post("/internal/knowledge/folders").set(auth).send({ name });

const getWorkbook = (id: string) =>
  request(app)
    .get(`/internal/knowledge/files/${id}/workbook`)
    .set(auth)
    .buffer(true)
    .parse(binaryParser);

const saveSpreadsheet = (id: string, data: Buffer, fileName = "edited.xlsx") =>
  request(app)
    .put(`/internal/knowledge/files/${id}/spreadsheet`)
    .set(auth)
    .attach("file", data, fileName);

const createSpreadsheet = (
  fields: {
    name?: string;
    format?: string;
    folderId?: string;
    visibility?: "internal" | "public";
    includeInPrompt?: boolean;
    description?: string;
  },
  data?: Buffer,
  fileName = "new.xlsx",
) => {
  const req = request(app).post("/internal/knowledge/spreadsheets").set(auth);
  if (fields.name !== undefined) req.field("name", fields.name);
  if (fields.format !== undefined) req.field("format", fields.format);
  if (fields.folderId !== undefined) req.field("folderId", fields.folderId);
  if (fields.visibility !== undefined)
    req.field("visibility", fields.visibility);
  if (fields.includeInPrompt !== undefined) {
    req.field("includeInPrompt", String(fields.includeInPrompt));
  }
  if (fields.description !== undefined) {
    req.field("description", fields.description);
  }
  if (data !== undefined) {
    req.attach("file", data, fileName);
  }
  return req;
};

describe("spreadsheet codec helpers", () => {
  it("classifies edit modes for spreadsheet and non-spreadsheet formats", () => {
    expect(spreadsheetEditMode("xlsx", "precios.xlsx")).toBe("xlsx-editable");
    expect(spreadsheetEditMode("xlsx", "macro.XLSM")).toBe("readonly");
    expect(spreadsheetEditMode("csv", "lista.csv")).toBe("csv-editable");
    expect(spreadsheetEditMode("csv", "lista.tsv")).toBe("csv-editable");
    expect(spreadsheetEditMode("xls", "legacy.xls")).toBe("readonly");
    expect(spreadsheetEditMode("ods", "hoja.ods")).toBe("readonly");
    expect(spreadsheetEditMode("pdf", "brochure.pdf")).toBeNull();
    expect(spreadsheetEditMode("md", "notas.md")).toBeNull();
  });

  it("detects TSV, semicolon, and comma delimiters ignoring quoted delimiters", () => {
    expect(detectCsvDelimiter("datos.TSV", "a,b;c\t1")).toBe("\t");
    expect(
      detectCsvDelimiter(
        "latam.csv",
        'Proyecto;Precio;Nota\n"Torre, Sur";150.000;"Amplio, luminoso"\n"Torre, Norte";180.000;"Vista al mar"',
      ),
    ).toBe(";");
    expect(
      detectCsvDelimiter(
        "standard.csv",
        'Proyecto,Precio,Nota\n"Torre; Sur",150000,"A; B"',
      ),
    ).toBe(",");
    expect(detectCsvDelimiter("single-col.csv", "SoloUnaColumna\nValor")).toBe(
      ",",
    );
  });
});

describe("GET /internal/knowledge/files/:id/workbook", () => {
  it("returns exact bytes for .xlsx, .xlsm, and .xls files", async () => {
    const xlsxBytes = makeSpreadsheet(
      [
        ["Proyecto", "Precio"],
        ["Torre Sur", "USD 150.000"],
      ],
      "xlsx",
    );
    const uploadedXlsx = (await upload("precios.xlsx", xlsxBytes).expect(201))
      .body.file;

    const xlsxRes = await getWorkbook(uploadedXlsx.id).expect(200);
    expect(xlsxRes.headers["content-type"]).toBe(MIME_BY_FORMAT.xlsx);
    expect(Buffer.compare(xlsxRes.body as Buffer, xlsxBytes)).toBe(0);

    // .xlsm returns exact bytes unchanged
    const xlsmUploaded = (await upload("planilla.xlsm", xlsxBytes).expect(201))
      .body.file;
    const xlsmRes = await getWorkbook(xlsmUploaded.id).expect(200);
    expect(xlsmRes.headers["content-type"]).toBe(MIME_BY_FORMAT.xlsx);
    expect(Buffer.compare(xlsmRes.body as Buffer, xlsxBytes)).toBe(0);

    // .xls returns exact bytes with xls MIME type
    const xlsBytes = makeSpreadsheet(
      [
        ["Unidad", "Precio"],
        ["101", 120000],
      ],
      "biff8",
    );
    const uploadedXls = (await upload("antiguo.xls", xlsBytes).expect(201)).body
      .file;
    const xlsRes = await getWorkbook(uploadedXls.id).expect(200);
    expect(xlsRes.headers["content-type"]).toBe(MIME_BY_FORMAT.xls);
    expect(Buffer.compare(xlsRes.body as Buffer, xlsBytes)).toBe(0);
  });

  it("converts comma CSV, semicolon UTF-8/Windows-1252 CSV, TSV, and ODS to readable .xlsx preserving strings and leading zeros", async () => {
    // Comma-delimited UTF-8 CSV with leading zeros, escaped quotes, embedded newlines, and leading/trailing spaces
    const commaCsv = [
      "Unidad,Telefono,Nota,Espacios",
      '001,099123456,"Dijo ""hola"", bien","  con espacios  "',
      '002,098765432,"Linea 1\nLinea 2",normal',
    ].join("\r\n");
    const uploadedComma = (
      await upload("unidades.csv", Buffer.from(commaCsv, "utf8")).expect(201)
    ).body.file;

    const commaWorkbook = await getWorkbook(uploadedComma.id).expect(200);
    expect(commaWorkbook.headers["content-type"]).toBe(MIME_BY_FORMAT.xlsx);
    expect(readFirstSheetRows(commaWorkbook.body as Buffer)).toEqual([
      ["Unidad", "Telefono", "Nota", "Espacios"],
      ["001", "099123456", 'Dijo "hola", bien', "  con espacios  "],
      ["002", "098765432", "Linea 1\nLinea 2", "normal"],
    ]);

    // Semicolon-delimited Windows-1252 CSV (typical LatAm Excel export with accents like ñ / ó)
    const win1252Semicolon = Buffer.from(
      "Proyecto;Tel\xe9fono;Descripci\xf3n\r\nEspa\xf1a;099001122;Piso 1, balc\xf3n",
      "latin1",
    );
    const uploadedWin = (
      await upload("latam.csv", win1252Semicolon).expect(201)
    ).body.file;
    const winWorkbook = await getWorkbook(uploadedWin.id).expect(200);
    expect(winWorkbook.headers["content-type"]).toBe(MIME_BY_FORMAT.xlsx);
    expect(readFirstSheetRows(winWorkbook.body as Buffer)).toEqual([
      ["Proyecto", "Teléfono", "Descripción"],
      ["España", "099001122", "Piso 1, balcón"],
    ]);

    // TSV
    const tsv = "Codigo\tNombre\tTelefono\n007\tAltamira, Sur\t091112233\n";
    const uploadedTsv = (
      await upload("tabla.tsv", Buffer.from(tsv, "utf8")).expect(201)
    ).body.file;
    const tsvWorkbook = await getWorkbook(uploadedTsv.id).expect(200);
    expect(tsvWorkbook.headers["content-type"]).toBe(MIME_BY_FORMAT.xlsx);
    expect(readFirstSheetRows(tsvWorkbook.body as Buffer)).toEqual([
      ["Codigo", "Nombre", "Telefono"],
      ["007", "Altamira, Sur", "091112233"],
    ]);

    // ODS
    const odsBytes = makeSpreadsheet(
      [
        ["Torre", "Estado"],
        ["Libertad", "Disponible"],
      ],
      "ods",
    );
    const uploadedOds = (await upload("estado.ods", odsBytes).expect(201)).body
      .file;
    const odsWorkbook = await getWorkbook(uploadedOds.id).expect(200);
    expect(odsWorkbook.headers["content-type"]).toBe(MIME_BY_FORMAT.xlsx);
    expect(readFirstSheetRows(odsWorkbook.body as Buffer)).toEqual([
      ["Torre", "Estado"],
      ["Libertad", "Disponible"],
    ]);
  });

  it("rejects non-spreadsheets with 400, missing storage with 404, and enforces company isolation", async () => {
    const pdf = (await upload("lista.pdf", makePdf("Precios")).expect(201)).body
      .file;
    const md = (await upload("notas.md", Buffer.from("# Notas")).expect(201))
      .body.file;

    const pdfRes = await request(app)
      .get(`/internal/knowledge/files/${pdf.id}/workbook`)
      .set(auth)
      .expect(400);
    expect(pdfRes.body.error.code).toBe("not_spreadsheet");

    const mdRes = await request(app)
      .get(`/internal/knowledge/files/${md.id}/workbook`)
      .set(auth)
      .expect(400);
    expect(mdRes.body.error.code).toBe("not_spreadsheet");

    // Row without storagePath -> 404
    const noStorage = await db.knowledgeFile.create({
      data: {
        companyId,
        name: "sin-archivo.xlsx",
        nameKey: "sin-archivo.xlsx",
        format: "xlsx",
        mimeType: MIME_BY_FORMAT.xlsx,
        sizeBytes: 10,
        sha256: "abc",
        text: "algo",
        charCount: 4,
        storagePath: null,
      },
    });
    await getWorkbook(noStorage.id).expect(404);

    // Foreign company file -> 404
    await getWorkbook(foreignXlsxFileId).expect(404);
  });

  it("handles CSV filenames with leading/trailing apostrophes (including at the 31-char truncation boundary) and marks CSV cells with '@' text number format", async () => {
    const quotedFile = (
      await upload(
        "'Precios'.csv",
        Buffer.from("Telefono,Codigo\n+59899123456,00123\n", "utf8"),
      ).expect(201)
    ).body.file;

    const quotedRes = await getWorkbook(quotedFile.id).expect(200);
    const quotedWb = XLSX.read(quotedRes.body as Buffer, {
      type: "buffer",
      cellNF: true,
    });
    expect(quotedWb.SheetNames).toEqual(["Precios"]);
    const sheet = quotedWb.Sheets["Precios"]!;
    expect(sheet["A1"]?.z).toBe("@");
    expect(sheet["B1"]?.z).toBe("@");
    expect(sheet["A2"]?.v).toBe("+59899123456");
    expect(sheet["A2"]?.z).toBe("@");
    expect(sheet["B2"]?.v).toBe("00123");
    expect(sheet["B2"]?.z).toBe("@");

    // 35-char stem where char 31 (index 30) is an apostrophe
    const boundaryName = `${"a".repeat(30)}'bcde.csv`;
    const boundaryFile = (
      await upload(boundaryName, Buffer.from("Col\nVal\n", "utf8")).expect(201)
    ).body.file;

    const boundaryRes = await getWorkbook(boundaryFile.id).expect(200);
    const boundaryWb = XLSX.read(boundaryRes.body as Buffer, {
      type: "buffer",
    });
    expect(boundaryWb.SheetNames).toEqual(["a".repeat(30)]);
  });
});

describe("PUT /internal/knowledge/files/:id/spreadsheet", () => {
  it("saves edited .xlsx losslessly, updates extracted text, metadata, prompt, and removes old storage object", async () => {
    const folder = (await createFolder("Proyectos").expect(201)).body.folder;
    const initialXlsx = makeSpreadsheet(
      [
        ["Unidad", "Precio"],
        ["101", "USD 150.000"],
      ],
      "xlsx",
    );
    const created = (
      await upload("Precios.xlsx", initialXlsx, {
        folderId: folder.id,
        visibility: "public",
        description: "Lista oficial",
      }).expect(201)
    ).body.file;
    const beforeRow = await db.knowledgeFile.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(beforeRow.storagePath).toBeTruthy();

    await new Promise((resolve) => setTimeout(resolve, 15));

    const editedXlsx = makeSpreadsheet(
      [
        ["Unidad", "Precio"],
        ["101", "USD 155.000"],
        ["102", "USD 175.000"],
      ],
      "xlsx",
    );
    const saved = await saveSpreadsheet(created.id, editedXlsx).expect(200);
    const expectedText =
      "## Hoja: Precios\nUnidad,Precio\n101,USD 155.000\n102,USD 175.000";

    expect(saved.body.file).toMatchObject({
      id: created.id,
      name: "Precios.xlsx",
      folderId: folder.id,
      format: "xlsx",
      mimeType: MIME_BY_FORMAT.xlsx,
      sizeBytes: editedXlsx.length,
      charCount: expectedText.length,
      visibility: "public",
      includeInPrompt: true,
      description: "Lista oficial",
      uploadedBy: "operador@test.com",
    });
    expect(new Date(saved.body.file.updatedAt).getTime()).toBeGreaterThan(
      beforeRow.updatedAt.getTime(),
    );

    const afterRow = await db.knowledgeFile.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(afterRow.storagePath).toBeTruthy();
    expect(afterRow.storagePath).not.toBe(beforeRow.storagePath);
    expect(afterRow.text).toBe(expectedText);

    // Exact uploaded bytes are preserved in storage / download / workbook.
    const downloaded = await request(app)
      .get(`/internal/knowledge/files/${created.id}/download`)
      .set(auth)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    expect(Buffer.compare(downloaded.body as Buffer, editedXlsx)).toBe(0);

    // Old storage object was cleaned up.
    await expect(
      ctx.storage.download(beforeRow.storagePath!),
    ).rejects.toThrow();

    // Prompt preview reflects the updated text.
    const preview = await request(app)
      .get("/internal/settings/prompt")
      .set(auth)
      .expect(200);
    expect(preview.body.system).toContain(
      '<document path="Proyectos / Precios.xlsx"',
    );
    expect(preview.body.system).toContain("102,USD 175.000");
  });

  it("saves edited comma CSV, semicolon CSV, and TSV back as UTF-8 delimited text preserving the original delimiter", async () => {
    // 1) Comma-delimited CSV
    const commaCsv = (
      await upload(
        "lista-coma.csv",
        Buffer.from("Unidad,Precio,Nota\n101,150000,Disponible\n", "utf8"),
      ).expect(201)
    ).body.file;

    // Build an edited workbook that includes trailing empty rows/columns and special chars
    const editedCommaXlsx = makeSpreadsheet(
      [
        ["Unidad", "Precio", "Nota", ""],
        ["101", "160000", 'Con, coma y "comillas"', ""],
        ["102", "180000", "Linea 1\nLinea 2", ""],
        ["", "", "", ""],
      ],
      "xlsx",
    );
    const savedComma = await saveSpreadsheet(
      commaCsv.id,
      editedCommaXlsx,
    ).expect(200);
    const expectedComma =
      'Unidad,Precio,Nota\n101,160000,"Con, coma y ""comillas"""\n102,180000,"Linea 1\nLinea 2"';
    expect(savedComma.body.file).toMatchObject({
      id: commaCsv.id,
      name: "lista-coma.csv",
      format: "csv",
      mimeType: MIME_BY_FORMAT.csv,
      sizeBytes: Buffer.byteLength(expectedComma, "utf8"),
      charCount: expectedComma.length,
    });
    const downloadedComma = await request(app)
      .get(`/internal/knowledge/files/${commaCsv.id}/download`)
      .set(auth)
      .expect(200);
    expect(downloadedComma.text).toBe(expectedComma);

    // 2) Semicolon-delimited CSV (Windows-1252 original -> saved as UTF-8 preserving `;`)
    const semicolonOriginal = Buffer.from(
      "Proyecto;Precio;Detalle\r\nEspa\xf1a;150.000;Con balc\xf3n",
      "latin1",
    );
    const semicolonCsv = (
      await upload("lista-puntoycoma.csv", semicolonOriginal).expect(201)
    ).body.file;
    const editedSemicolonXlsx = makeSpreadsheet(
      [
        ["Proyecto", "Precio", "Detalle"],
        ["España", "165.000", "Con balcón; piso 4"],
      ],
      "xlsx",
    );
    const savedSemicolon = await saveSpreadsheet(
      semicolonCsv.id,
      editedSemicolonXlsx,
    ).expect(200);
    const expectedSemicolon =
      'Proyecto;Precio;Detalle\nEspaña;165.000;"Con balcón; piso 4"';
    expect(savedSemicolon.body.file).toMatchObject({
      format: "csv",
      mimeType: MIME_BY_FORMAT.csv,
    });
    const downloadedSemicolon = await request(app)
      .get(`/internal/knowledge/files/${semicolonCsv.id}/download`)
      .set(auth)
      .expect(200);
    expect(downloadedSemicolon.text).toBe(expectedSemicolon);

    // 3) TSV
    const tsvFile = (
      await upload(
        "tabla.tsv",
        Buffer.from("Codigo\tNombre\n001\tTorre Sur\n", "utf8"),
      ).expect(201)
    ).body.file;
    const editedTsvXlsx = makeSpreadsheet(
      [
        ["Codigo", "Nombre"],
        ["001", "Torre Sur Renovada"],
        ["002", "Torre\tNorte"],
      ],
      "xlsx",
    );
    const savedTsv = await saveSpreadsheet(tsvFile.id, editedTsvXlsx).expect(
      200,
    );
    const expectedTsv =
      'Codigo\tNombre\n001\tTorre Sur Renovada\n002\t"Torre\tNorte"';
    expect(savedTsv.body.file).toMatchObject({
      name: "tabla.tsv",
      format: "csv",
      mimeType: MIME_BY_FORMAT.csv,
    });
    const downloadedTsv = await request(app)
      .get(`/internal/knowledge/files/${tsvFile.id}/download`)
      .set(auth)
      .expect(200);
    expect(downloadedTsv.text).toBe(expectedTsv);

    // Prompt preview includes updated CSV/TSV text.
    const preview = await request(app)
      .get("/internal/settings/prompt")
      .set(auth)
      .expect(200);
    expect(preview.body.system).toContain("Torre Sur Renovada");
    expect(preview.body.system).toContain(
      'España;165.000;"Con balcón; piso 4"',
    );
  });

  it("rejects non-editable formats, missing file, corrupt payloads, empty workbooks, char limits, and cross-company edits, while exempting attach-only public files", async () => {
    const sampleXlsx = makeSpreadsheet([["A", "B"]], "xlsx");
    const xls = (
      await upload("legacy.xls", makeSpreadsheet([["A", "1"]], "biff8")).expect(
        201,
      )
    ).body.file;
    const xlsm = (await upload("macros.xlsm", sampleXlsx).expect(201)).body
      .file;
    const ods = (
      await upload("hoja.ods", makeSpreadsheet([["A", "1"]], "ods")).expect(201)
    ).body.file;
    const md = (await upload("doc.md", Buffer.from("# Hola")).expect(201)).body
      .file;
    const pdf = (await upload("brochure.pdf", makePdf("Texto")).expect(201))
      .body.file;

    for (const readonlyFile of [xls, xlsm, ods, md, pdf]) {
      const res = await saveSpreadsheet(readonlyFile.id, sampleXlsx).expect(
        400,
      );
      expect(res.body.error.code).toBe("spreadsheet_not_editable");
    }

    const editableXlsx = (await upload("editable.xlsx", sampleXlsx).expect(201))
      .body.file;
    const editableCsv = (
      await upload("editable.csv", Buffer.from("A,B\n1,2")).expect(201)
    ).body.file;

    // Missing file -> 400 missing_file
    const missingRes = await request(app)
      .put(`/internal/knowledge/files/${editableXlsx.id}/spreadsheet`)
      .set(auth)
      .expect(400);
    expect(missingRes.body.error.code).toBe("missing_file");

    // Corrupt non-zip payload -> 422 corrupt_file
    const corruptRes = await saveSpreadsheet(
      editableXlsx.id,
      Buffer.from("not a zip"),
    ).expect(422);
    expect(corruptRes.body.error.code).toBe("corrupt_file");

    // Empty workbook on internal .xlsx and .csv -> 422 empty_text
    const emptyXlsxRes = await saveSpreadsheet(
      editableXlsx.id,
      makeEmptyXlsx(),
    ).expect(422);
    expect(emptyXlsxRes.body.error.code).toBe("empty_text");

    const emptyCsvRes = await saveSpreadsheet(
      editableCsv.id,
      makeEmptyXlsx(),
    ).expect(422);
    expect(emptyCsvRes.body.error.code).toBe("empty_text");

    // Exceeds maxCharsPerFile (400) -> 422 file_text_too_long
    const overPerFileXlsx = makeSpreadsheet(
      [["Texto", "x".repeat(410)]],
      "xlsx",
    );
    const overPerFileRes = await saveSpreadsheet(
      editableXlsx.id,
      overPerFileXlsx,
    ).expect(422);
    expect(overPerFileRes.body.error.code).toBe("file_text_too_long");

    // Fill quota so total exceeds maxCharsTotal (600) -> 422 company_text_limit
    await upload("relleno.txt", Buffer.from("r".repeat(350))).expect(201);
    const overTotalXlsx = makeSpreadsheet([["Texto", "y".repeat(300)]], "xlsx");
    const overTotalRes = await saveSpreadsheet(
      editableXlsx.id,
      overTotalXlsx,
    ).expect(422);
    expect(overTotalRes.body.error.code).toBe("company_text_limit");

    // Attach-only public spreadsheet bypasses per-file and per-company char limits
    const attachOnly = (
      await upload(
        "catalogo-largo.xlsx",
        makeSpreadsheet([["Item", "z".repeat(450)]], "xlsx"),
        { visibility: "public", includeInPrompt: false },
      ).expect(201)
    ).body.file;
    const savedAttachOnly = await saveSpreadsheet(
      attachOnly.id,
      makeSpreadsheet([["Item", "w".repeat(550)]], "xlsx"),
    ).expect(200);
    expect(savedAttachOnly.body.file).toMatchObject({
      id: attachOnly.id,
      visibility: "public",
      includeInPrompt: false,
    });
    expect(savedAttachOnly.body.file.charCount).toBeGreaterThan(550);

    // Cross-company isolation -> 404 and foreign file stays untouched
    await saveSpreadsheet(foreignXlsxFileId, sampleXlsx).expect(404);
    const foreignAfter = await db.knowledgeFile.findUniqueOrThrow({
      where: { id: foreignXlsxFileId },
    });
    expect(foreignAfter.text).toBe("## Hoja: Precios\nAjeno,100");
  });

  it("rejects files exceeding maxFileBytes with 413 file_too_large", async () => {
    const editableXlsx = (
      await upload("grande.xlsx", makeSpreadsheet([["A", "1"]], "xlsx")).expect(
        201,
      )
    ).body.file;

    // Starts with ZIP magic bytes (PK\x03\x04) so it passes container check and hits maxFileBytes (200_000)
    const oversized = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.alloc(limits.maxFileBytes + 1024),
    ]);
    const res = await saveSpreadsheet(editableXlsx.id, oversized).expect(413);
    expect(res.body.error.code).toBe("file_too_large");
  });

  it("rejects valid ZIP archives that are not spreadsheets (e.g. .docx) with 422 corrupt_file", async () => {
    const editableXlsx = (
      await upload("hoja.xlsx", makeSpreadsheet([["A", "1"]], "xlsx")).expect(
        201,
      )
    ).body.file;
    const editableCsv = (
      await upload("hoja.csv", Buffer.from("A,B\n1,2")).expect(201)
    ).body.file;

    const docxBytes = await makeDocx(["Esto es un Word, no un Excel"]);

    const xlsxRes = await saveSpreadsheet(editableXlsx.id, docxBytes).expect(
      422,
    );
    expect(xlsxRes.body.error.code).toBe("corrupt_file");

    const csvRes = await saveSpreadsheet(editableCsv.id, docxBytes).expect(422);
    expect(csvRes.body.error.code).toBe("corrupt_file");
  });

  it("allows clearing a public spreadsheet to empty (charCount === 0)", async () => {
    const publicXlsx = (
      await upload(
        "publico.xlsx",
        makeSpreadsheet([["Unidad", "101"]], "xlsx"),
        { visibility: "public" },
      ).expect(201)
    ).body.file;
    const publicCsv = (
      await upload("publico.csv", Buffer.from("Unidad,Precio\n101,150000"), {
        visibility: "public",
      }).expect(201)
    ).body.file;

    const savedXlsx = await saveSpreadsheet(
      publicXlsx.id,
      makeEmptyXlsx(),
    ).expect(200);
    expect(savedXlsx.body.file).toMatchObject({
      id: publicXlsx.id,
      visibility: "public",
      charCount: 0,
    });

    const savedCsv = await saveSpreadsheet(
      publicCsv.id,
      makeEmptyXlsx(),
    ).expect(200);
    expect(savedCsv.body.file).toMatchObject({
      id: publicCsv.id,
      visibility: "public",
      charCount: 0,
    });
  });

  it("keeps the previous storage object when still referenced by Message.mediaPath", async () => {
    const originalBytes = makeSpreadsheet([["Unidad", "101"]], "xlsx");
    const created = (
      await upload("adjunto.xlsx", originalBytes, {
        visibility: "public",
      }).expect(201)
    ).body.file;
    const beforeRow = await db.knowledgeFile.findUniqueOrThrow({
      where: { id: created.id },
    });
    const originalStoragePath = beforeRow.storagePath!;

    const thread = await db.thread.create({
      data: {
        companyId,
        phone: "+59899111222",
        waId: "59899111222",
      },
    });
    await db.message.create({
      data: {
        companyId,
        threadId: thread.id,
        direction: "outbound",
        type: "document",
        body: "",
        mediaPath: originalStoragePath,
        mediaMimeType: MIME_BY_FORMAT.xlsx,
        mediaFileName: "adjunto.xlsx",
      },
    });

    const editedBytes = makeSpreadsheet([["Unidad", "102"]], "xlsx");
    await saveSpreadsheet(created.id, editedBytes).expect(200);

    const afterRow = await db.knowledgeFile.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(afterRow.storagePath).not.toBe(originalStoragePath);

    // Original storage object must remain downloadable because the message references it.
    const storedOriginal = await ctx.storage.download(originalStoragePath);
    expect(Buffer.compare(storedOriginal.data, originalBytes)).toBe(0);
  });

  it("cleans up the newly uploaded storage object if withKnowledgeLock rejects", async () => {
    const fakeStorage = ctx.storage as FakeFileStorage;
    const editableXlsx = (
      await upload("cuota.xlsx", makeSpreadsheet([["A", "1"]], "xlsx")).expect(
        201,
      )
    ).body.file;
    await upload("relleno.txt", Buffer.from("r".repeat(380))).expect(201);

    const keysBefore = new Set(fakeStorage.files.keys());

    const overTotalRes = await saveSpreadsheet(
      editableXlsx.id,
      makeSpreadsheet([["Texto", "y".repeat(300)]], "xlsx"),
    ).expect(422);
    expect(overTotalRes.body.error.code).toBe("company_text_limit");

    expect(new Set(fakeStorage.files.keys())).toEqual(keysBefore);
  });

  it("preserves leading empty row and empty column A when saving a CSV from a sparse !ref (B2:C3) workbook", async () => {
    const commaCsv = (
      await upload("sparse-comma.csv", Buffer.from("A,B,C\n1,2,3")).expect(201)
    ).body.file;
    const semiCsv = (
      await upload("sparse-semi.csv", Buffer.from("A;B;C\n1;2;3")).expect(201)
    ).body.file;

    const sparseXlsx = makeSparseXlsx();

    await saveSpreadsheet(commaCsv.id, sparseXlsx).expect(200);
    const downloadedComma = await request(app)
      .get(`/internal/knowledge/files/${commaCsv.id}/download`)
      .set(auth)
      .expect(200);
    expect(downloadedComma.text).toBe(",,\n,B2,C2\n,B3,C3");

    await saveSpreadsheet(semiCsv.id, sparseXlsx).expect(200);
    const downloadedSemi = await request(app)
      .get(`/internal/knowledge/files/${semiCsv.id}/download`)
      .set(auth)
      .expect(200);
    expect(downloadedSemi.text).toBe(";;\n;B2;C2\n;B3;C3");
  });
});

describe("POST /internal/knowledge/spreadsheets", () => {
  it("normalizes spreadsheet document names for xlsx and csv", () => {
    expect(spreadsheetDocumentName("  Precios  ", "xlsx")).toBe("Precios.xlsx");
    expect(spreadsheetDocumentName("Precios.XLSX", "xlsx")).toBe(
      "Precios.XLSX",
    );
    expect(spreadsheetDocumentName("  Lista  ", "csv")).toBe("Lista.csv");
    expect(spreadsheetDocumentName("Lista.CSV", "csv")).toBe("Lista.CSV");
    expect(() => spreadsheetDocumentName(".xlsx", "xlsx")).toThrow();
    expect(() => spreadsheetDocumentName("  .CSV ", "csv")).toThrow();
  });

  it("creates an .xlsx at root preserving multi-sheet/formulas/formats, downloadable, workbook-readable, and included in prompt", async () => {
    const richXlsx = makeRichMultiSheetXlsx();
    const created = await createSpreadsheet(
      {
        name: "  Lista de Precios  ",
        format: "xlsx",
        description: "  Tarifario vigente  ",
      },
      richXlsx,
    ).expect(201);

    const expectedText =
      "## Hoja: Precios\nUnidad,Base,Total\n101,100,120\n\n## Hoja: Notas\nCampo,Valor\nMoneda,USD";
    expect(created.body.file).toMatchObject({
      folderId: null,
      name: "Lista de Precios.xlsx",
      format: "xlsx",
      formatLabel: "Excel",
      mimeType: MIME_BY_FORMAT.xlsx,
      sizeBytes: richXlsx.length,
      charCount: expectedText.length,
      visibility: "internal",
      includeInPrompt: true,
      hasFile: true,
      description: "Tarifario vigente",
      uploadedBy: "operador@test.com",
    });

    // Exact bytes are preserved in download and workbook endpoints (multi-sheet, formulas, number formats).
    const downloaded = await request(app)
      .get(`/internal/knowledge/files/${created.body.file.id}/download`)
      .set(auth)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    expect(Buffer.compare(downloaded.body as Buffer, richXlsx)).toBe(0);

    const workbookRes = await getWorkbook(created.body.file.id).expect(200);
    expect(workbookRes.headers["content-type"]).toBe(MIME_BY_FORMAT.xlsx);
    expect(Buffer.compare(workbookRes.body as Buffer, richXlsx)).toBe(0);

    const parsedWb = XLSX.read(workbookRes.body as Buffer, {
      type: "buffer",
      cellFormula: true,
      cellNF: true,
    });
    expect(parsedWb.SheetNames).toEqual(["Precios", "Notas"]);
    expect(parsedWb.Sheets["Precios"]?.["C2"]?.f).toBe("B2*1.2");
    expect(parsedWb.Sheets["Precios"]?.["C2"]?.z).toBe("#,##0");

    // Extracted text enters prompt preview.
    const preview = await request(app)
      .get("/internal/settings/prompt")
      .set(auth)
      .expect(200);
    expect(preview.body.system).toContain(
      '<document path="Lista de Precios.xlsx"',
    );
    expect(preview.body.system).toContain('description="Tarifario vigente"');
    expect(preview.body.system).toContain("## Hoja: Precios");
    expect(preview.body.system).toContain("Moneda,USD");

    // Providing an explicit .xlsx extension does not double-append .xlsx.
    const explicit = await createSpreadsheet(
      { name: "Resumen.XLSX", format: "xlsx" },
      makeSpreadsheet([["Col", "Val"]], "xlsx"),
    ).expect(201);
    expect(explicit.body.file.name).toBe("Resumen.XLSX");
  });

  it("creates a .csv inside a folder converting .xlsx to UTF-8 comma-delimited CSV without double extension", async () => {
    const folder = (await createFolder("Comercial").expect(201)).body.folder;
    const xlsxInput = makeSpreadsheet(
      [
        ["Unidad", "Precio", "Nota", ""],
        ["001", "USD 150.000", 'Con, coma y "comillas"', ""],
        ["002", "USD 180.000", "Piso 4\nBalcón", ""],
        ["", "", "", ""],
      ],
      "xlsx",
    );

    const created = await createSpreadsheet(
      {
        name: "Unidades",
        format: "csv",
        folderId: folder.id,
        description: "  Stock actualizado  ",
      },
      xlsxInput,
    ).expect(201);

    const expectedCsv =
      'Unidad,Precio,Nota\n001,USD 150.000,"Con, coma y ""comillas"""\n002,USD 180.000,"Piso 4\nBalcón"';
    expect(created.body.file).toMatchObject({
      folderId: folder.id,
      name: "Unidades.csv",
      format: "csv",
      formatLabel: "CSV",
      mimeType: MIME_BY_FORMAT.csv,
      sizeBytes: Buffer.byteLength(expectedCsv, "utf8"),
      charCount: expectedCsv.length,
      visibility: "internal",
      includeInPrompt: true,
      hasFile: true,
      description: "Stock actualizado",
    });

    // Downloadable as text/csv with UTF-8 comma-delimited contents.
    const downloaded = await request(app)
      .get(`/internal/knowledge/files/${created.body.file.id}/download`)
      .set(auth)
      .expect(200);
    expect(downloaded.headers["content-type"]).toContain("text/csv");
    expect(downloaded.text).toBe(expectedCsv);

    // Workbook endpoint re-opens the created CSV cleanly.
    const workbookRes = await getWorkbook(created.body.file.id).expect(200);
    expect(workbookRes.headers["content-type"]).toBe(MIME_BY_FORMAT.xlsx);
    expect(readFirstSheetRows(workbookRes.body as Buffer)).toEqual([
      ["Unidad", "Precio", "Nota"],
      ["001", "USD 150.000", 'Con, coma y "comillas"'],
      ["002", "USD 180.000", "Piso 4\nBalcón"],
    ]);

    // Extracted text enters prompt with folder path.
    const preview = await request(app)
      .get("/internal/settings/prompt")
      .set(auth)
      .expect(200);
    expect(preview.body.system).toContain(
      '<document path="Comercial / Unidades.csv"',
    );
    expect(preview.body.system).toContain('description="Stock actualizado"');
    expect(preview.body.system).toContain("001,USD 150.000");

    // Explicit .csv extension does not become .csv.csv.
    const explicitCsv = await createSpreadsheet(
      {
        name: "Clientes.CSV",
        format: "csv",
        folderId: folder.id,
      },
      makeSpreadsheet([["Nombre", "Ciudad"]], "xlsx"),
    ).expect(201);
    expect(explicitCsv.body.file.name).toBe("Clientes.CSV");
  });

  it("rejects case-insensitive duplicate names in the same folder with 409 name_taken without overwriting or leaking storage, and allows same name in another folder", async () => {
    const fakeStorage = ctx.storage as FakeFileStorage;
    const folder = (await createFolder("Torres").expect(201)).body.folder;
    const originalXlsx = makeSpreadsheet([["Unidad", "Original"]], "xlsx");
    const first = (
      await createSpreadsheet(
        { name: "Precios", format: "xlsx" },
        originalXlsx,
      ).expect(201)
    ).body.file;

    const keysBeforeCollision = new Set(fakeStorage.files.keys());

    const clash = await createSpreadsheet(
      { name: "precios.XLSX", format: "xlsx" },
      makeSpreadsheet([["Unidad", "Sobrescrito"]], "xlsx"),
    ).expect(409);
    expect(clash.body.error.code).toBe("name_taken");

    // Original row and storage remain untouched, and no orphan blob was left behind.
    const stored = await db.knowledgeFile.findUniqueOrThrow({
      where: { id: first.id },
    });
    expect(stored.text).toContain("Original");
    expect(stored.text).not.toContain("Sobrescrito");
    expect(new Set(fakeStorage.files.keys())).toEqual(keysBeforeCollision);

    // Same name inside a different folder succeeds.
    const inFolder = await createSpreadsheet(
      { name: "Precios", format: "xlsx", folderId: folder.id },
      makeSpreadsheet([["Unidad", "En carpeta"]], "xlsx"),
    ).expect(201);
    expect(inFolder.body.file).toMatchObject({
      folderId: folder.id,
      name: "Precios.xlsx",
    });
  });

  it("rejects invalid names with 400 invalid_name without leaking storage", async () => {
    const fakeStorage = ctx.storage as FakeFileStorage;
    const sampleXlsx = makeSpreadsheet([["A", "1"]], "xlsx");
    const keysBefore = new Set(fakeStorage.files.keys());

    const invalidCases: Array<{ name: string; format: "xlsx" | "csv" }> = [
      { name: "", format: "xlsx" },
      { name: "   ", format: "csv" },
      { name: "a/b", format: "xlsx" },
      { name: "a\\b", format: "csv" },
      { name: ".xlsx", format: "xlsx" },
      { name: "  .XLSX ", format: "xlsx" },
      { name: ".csv", format: "csv" },
      { name: "  .CSV ", format: "csv" },
      { name: "a".repeat(196), format: "xlsx" },
      { name: "a".repeat(197), format: "csv" },
      { name: "a".repeat(201), format: "xlsx" },
    ];

    for (const tc of invalidCases) {
      const res = await createSpreadsheet(
        { name: tc.name, format: tc.format },
        sampleXlsx,
      ).expect(400);
      expect(res.body.error.code).toBe("invalid_name");
    }

    expect(new Set(fakeStorage.files.keys())).toEqual(keysBefore);
  });

  it("rejects missing file, corrupt payloads, empty internal sheets, byte/char limits, invalid visibility combos, and foreign folders with no leaked storage blobs", async () => {
    const fakeStorage = ctx.storage as FakeFileStorage;
    const sampleXlsx = makeSpreadsheet([["A", "1"]], "xlsx");
    const keysStart = new Set(fakeStorage.files.keys());

    // Missing file -> 400 missing_file
    const missingRes = await createSpreadsheet({
      name: "SinArchivo",
      format: "xlsx",
    }).expect(400);
    expect(missingRes.body.error.code).toBe("missing_file");

    // Corrupt non-xlsx bytes -> 422 corrupt_file
    const corruptRes = await createSpreadsheet(
      { name: "Corrupto", format: "xlsx" },
      Buffer.from("not a zip"),
    ).expect(422);
    expect(corruptRes.body.error.code).toBe("corrupt_file");

    // Valid zip that is not an Excel workbook (.docx) -> 422 corrupt_file for both xlsx and csv
    const docxBytes = await makeDocx(["Documento Word"]);
    const docxAsXlsx = await createSpreadsheet(
      { name: "FalsoXlsx", format: "xlsx" },
      docxBytes,
    ).expect(422);
    expect(docxAsXlsx.body.error.code).toBe("corrupt_file");

    const docxAsCsv = await createSpreadsheet(
      { name: "FalsoCsv", format: "csv" },
      docxBytes,
    ).expect(422);
    expect(docxAsCsv.body.error.code).toBe("corrupt_file");

    // Empty internal spreadsheet -> 422 empty_text (both xlsx and csv)
    const emptyXlsx = await createSpreadsheet(
      { name: "VacioXlsx", format: "xlsx" },
      makeEmptyXlsx(),
    ).expect(422);
    expect(emptyXlsx.body.error.code).toBe("empty_text");

    const emptyCsv = await createSpreadsheet(
      { name: "VacioCsv", format: "csv" },
      makeEmptyXlsx(),
    ).expect(422);
    expect(emptyCsv.body.error.code).toBe("empty_text");

    // Over maxFileBytes (200_000) -> 413 file_too_large
    const oversized = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.alloc(limits.maxFileBytes + 1024),
    ]);
    const tooLarge = await createSpreadsheet(
      { name: "Grande", format: "xlsx" },
      oversized,
    ).expect(413);
    expect(tooLarge.body.error.code).toBe("file_too_large");

    // Over maxCharsPerFile (400) -> 422 file_text_too_long
    const overPerFile = await createSpreadsheet(
      { name: "Largo", format: "xlsx" },
      makeSpreadsheet([["Texto", "x".repeat(410)]], "xlsx"),
    ).expect(422);
    expect(overPerFile.body.error.code).toBe("file_text_too_long");

    // internal + includeInPrompt: false -> 422 include_in_prompt_requires_public
    const invalidCombo = await createSpreadsheet(
      {
        name: "InternoExcluido",
        format: "xlsx",
        visibility: "internal",
        includeInPrompt: false,
      },
      sampleXlsx,
    ).expect(422);
    expect(invalidCombo.body.error.code).toBe(
      "include_in_prompt_requires_public",
    );

    // Foreign folderId -> 404 (must clean up uploaded storage blob)
    await createSpreadsheet(
      { name: "Intruso", format: "xlsx", folderId: foreignFolderId },
      sampleXlsx,
    ).expect(404);

    expect(new Set(fakeStorage.files.keys())).toEqual(keysStart);

    // Over maxCharsTotal (600) -> 422 company_text_limit (must clean up uploaded storage blob)
    await upload("relleno.txt", Buffer.from("r".repeat(380))).expect(201);
    const keysAfterFiller = new Set(fakeStorage.files.keys());

    const overTotal = await createSpreadsheet(
      { name: "ExcedeTotal", format: "xlsx" },
      makeSpreadsheet([["Texto", "y".repeat(300)]], "xlsx"),
    ).expect(422);
    expect(overTotal.body.error.code).toBe("company_text_limit");
    expect(new Set(fakeStorage.files.keys())).toEqual(keysAfterFiller);
  });

  it("supports visibility: public with includeInPrompt: false (attach-only, allows empty sheet and skips char limits)", async () => {
    await upload("relleno.txt", Buffer.from("r".repeat(380))).expect(201);

    // Empty public attach-only spreadsheet succeeds for both .xlsx and .csv.
    const emptyPublicXlsx = await createSpreadsheet(
      {
        name: "Plantilla Vacia",
        format: "xlsx",
        visibility: "public",
        includeInPrompt: false,
      },
      makeEmptyXlsx(),
    ).expect(201);
    expect(emptyPublicXlsx.body.file).toMatchObject({
      name: "Plantilla Vacia.xlsx",
      format: "xlsx",
      visibility: "public",
      includeInPrompt: false,
      charCount: 0,
    });

    const emptyPublicCsv = await createSpreadsheet(
      {
        name: "CSV Vacio",
        format: "csv",
        visibility: "public",
        includeInPrompt: false,
      },
      makeEmptyXlsx(),
    ).expect(201);
    expect(emptyPublicCsv.body.file).toMatchObject({
      name: "CSV Vacio.csv",
      format: "csv",
      visibility: "public",
      includeInPrompt: false,
      charCount: 0,
    });

    // Oversized text public attach-only spreadsheet skips per-file (400) and company total (600) char limits.
    const longPublic = await createSpreadsheet(
      {
        name: "Catalogo Extenso",
        format: "xlsx",
        visibility: "public",
        includeInPrompt: false,
        description: "Planilla descargable",
      },
      makeSpreadsheet([["Item", "z".repeat(500)]], "xlsx"),
    ).expect(201);
    expect(longPublic.body.file).toMatchObject({
      name: "Catalogo Extenso.xlsx",
      visibility: "public",
      includeInPrompt: false,
      description: "Planilla descargable",
    });
    expect(longPublic.body.file.charCount).toBeGreaterThan(500);

    // Used prompt chars only reflects relleno.txt (380), and prompt lists Catalogo Extenso only in <sendable_files>.
    const list = await request(app)
      .get("/internal/knowledge/files")
      .set(auth)
      .expect(200);
    expect(list.body.usage.usedChars).toBe(380);

    const preview = await request(app)
      .get("/internal/settings/prompt")
      .set(auth)
      .expect(200);
    expect(preview.body.system).not.toContain(
      '<document path="Catalogo Extenso.xlsx"',
    );
    expect(preview.body.system).toContain(
      `<file id="${longPublic.body.file.id}" path="Catalogo Extenso.xlsx" format="xlsx" description="Planilla descargable" />`,
    );
  });
});
