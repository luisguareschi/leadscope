import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  decodeText,
  extractKnowledgeText,
  htmlToText,
  KnowledgeExtractionError,
} from "../../src/integrations/knowledge/extract-text.js";
import {
  makeDocx,
  makeOdt,
  makePdf,
  makePptx,
  makeSpreadsheet,
} from "../support/file-fixtures.js";

async function extractionError(filename: string, data: Buffer) {
  try {
    await extractKnowledgeText(filename, data);
  } catch (error) {
    if (error instanceof KnowledgeExtractionError) return error.code;
    throw error;
  }
  throw new Error("expected extraction to fail");
}

describe("extractKnowledgeText", () => {
  it("reads PDF text", async () => {
    const result = await extractKnowledgeText(
      "ficha.pdf",
      makePdf("Precio desde USD 150.000"),
    );
    expect(result).toEqual({ format: "pdf", text: "Precio desde USD 150.000" });
  });

  it("rejects a PDF with no text layer as a scan", async () => {
    expect(await extractionError("escaneado.pdf", makePdf(""))).toBe(
      "empty_text",
    );
  });

  it("reads Word documents", async () => {
    const result = await extractKnowledgeText(
      "faq.docx",
      await makeDocx(["Entrega: diciembre 2027", "Orientación norte"]),
    );
    expect(result.format).toBe("docx");
    expect(result.text).toBe("Entrega: diciembre 2027\n\nOrientación norte");
  });

  it.each(["xlsx", "biff8", "ods"] as const)(
    "reads %s spreadsheets as one CSV block per sheet",
    async (bookType) => {
      const extension = bookType === "biff8" ? "xls" : bookType;
      const data = makeSpreadsheet(
        [
          ["Proyecto", "Precio desde", "Entrega"],
          ["Torre Sur", "USD 150.000", "2027"],
        ],
        bookType,
      );
      const result = await extractKnowledgeText(`precios.${extension}`, data);
      expect(result.format).toBe(extension);
      expect(result.text).toBe(
        "## Hoja: Precios\nProyecto,Precio desde,Entrega\nTorre Sur,USD 150.000,2027",
      );
    },
  );

  it("splits side-by-side tables separated by empty columns into blocks", async () => {
    // Altamira Libertad: margin, Apartamentos B-L, two blank columns,
    // Garajes O-Q, one blank column, Barbacoas S-U.
    const row = (apto: string[], garaje: string[], barbacoa: string[]) => [
      "",
      ...apto,
      ...Array(11 - apto.length).fill(""),
      "",
      "",
      ...garaje,
      ...Array(3 - garaje.length).fill(""),
      "",
      ...barbacoa,
    ];
    const apto = [
      "001",
      "Frente",
      "3",
      "2",
      "85.2",
      "10.1",
      "90.5",
      "0",
      "185.8",
      "Disponible",
      "USD 459,627",
    ];
    const data = makeSpreadsheet(
      [
        row([], ["LISTA DE PRECIOS OCTUBRE 2026"], []),
        row([], ["DIRECCIÓN: Libertad 2408"], []),
        row(
          [
            "N° APTO",
            "VISTA",
            "DORMITORIOS",
            "BAÑOS",
            "ÁREA INTERIOR",
            "TERRAZA",
            "PATIO",
            "BALCÓN",
            "TOTAL",
            "ESTADO",
            "PRECIO IVA Incl.",
          ],
          ["N°", "ÁREA", "PRECIO IVA Incl."],
          ["N°", "ÁREA", "PRECIO IVA Incl."],
        ),
        row(["PISO 0"], [], []),
        row(apto, ["G1", "12.5", "VENDIDO"], ["B1", "20", "VENDIDO"]),
        row([], ["G2", "12.5", "USD 25,000"], []),
      ],
      "xlsx",
    );
    const { text } = await extractKnowledgeText("libertad.xlsx", data);
    const blocks = text.replace("## Hoja: Precios\n", "").split("\n\n");
    expect(blocks).toEqual([
      [
        "N° APTO,VISTA,DORMITORIOS,BAÑOS,ÁREA INTERIOR,TERRAZA,PATIO,BALCÓN,TOTAL,ESTADO,PRECIO IVA Incl.",
        "PISO 0",
        '001,Frente,3,2,85.2,10.1,90.5,0,185.8,Disponible,"USD 459,627"',
      ].join("\n"),
      [
        "LISTA DE PRECIOS OCTUBRE 2026",
        "DIRECCIÓN: Libertad 2408",
        "N°,ÁREA,PRECIO IVA Incl.",
        "G1,12.5,VENDIDO",
        'G2,12.5,"USD 25,000"',
      ].join("\n"),
      ["N°,ÁREA,PRECIO IVA Incl.", "B1,20,VENDIDO"].join("\n"),
    ]);
    const aptoLine = text.split("\n").find((line) => line.startsWith("001,"));
    expect(aptoLine).toContain("USD 459,627");
    expect(aptoLine).not.toContain("VENDIDO");
  });

  it("splits apartments, offers, and garages on one sheet", async () => {
    // Altamira Tres Cruces: margin, Apartamentos B-J, blank, Ofertas L-N,
    // blank, Garajes P-T.
    const data = makeSpreadsheet(
      [
        [
          "",
          "APTO.",
          "VISTA",
          "DORMITORIOS",
          "BAÑOS",
          "ÁREA",
          "TERRAZA",
          "TOTAL",
          "ESTADO",
          "PRECIO IVA INCL.",
          "",
          "APTO.",
          "PRECIO CONTADO",
          "PRECIO FINANCIACION EN OBRA",
          "",
          "GGE.",
          "ÁREA",
          "BOX",
          "ÁREA",
          "PRECIO IVA INCL.",
        ],
        [
          "",
          "101",
          "Norte",
          "1",
          "1",
          "45",
          "5",
          "50",
          "Disponible",
          "USD 150.000",
          "",
          "101",
          "USD 140.000",
          "USD 150.000",
          "",
          "1",
          "12",
          "",
          "",
          "VENDIDO",
        ],
        [
          "",
          "102",
          "Sur",
          "2",
          "1",
          "60",
          "6",
          "66",
          "Reservado",
          "USD 190.000",
          "",
          "",
          "",
          "",
          "",
          "Condiciones: 30% firma, saldo en obra",
        ],
      ],
      "xlsx",
    );
    const { text } = await extractKnowledgeText("tres-cruces.xlsx", data);
    expect(text).toBe(
      [
        "## Hoja: Precios",
        "APTO.,VISTA,DORMITORIOS,BAÑOS,ÁREA,TERRAZA,TOTAL,ESTADO,PRECIO IVA INCL.",
        "101,Norte,1,1,45,5,50,Disponible,USD 150.000",
        "102,Sur,2,1,60,6,66,Reservado,USD 190.000",
        "",
        "APTO.,PRECIO CONTADO,PRECIO FINANCIACION EN OBRA",
        "101,USD 140.000,USD 150.000",
        "",
        "GGE.,ÁREA,BOX,ÁREA,PRECIO IVA INCL.",
        "1,12,,,VENDIDO",
        '"Condiciones: 30% firma, saldo en obra"',
      ].join("\n"),
    );
  });

  it("keeps a cell with line breaks on its row and drops blank margins", async () => {
    const data = makeSpreadsheet(
      [
        ["", "", "", ""],
        ["", "Proyecto", "Notas", ""],
        ["", "Torre Sur", 'Entrega\n2027, "llave"\r\nen mano', ""],
        ["", "", "", ""],
      ],
      "xlsx",
    );
    const { text } = await extractKnowledgeText("notas.xlsx", data);
    expect(text).toBe(
      '## Hoja: Precios\nProyecto,Notas\nTorre Sur,"Entrega 2027, ""llave"" en mano"',
    );
  });

  it("handles spreadsheets with an inflated dimension range of hundreds of thousands of blank rows", async () => {
    const base = makeSpreadsheet(
      [
        ["Apto", "Precio"],
        ["101", "USD 150,000"],
      ],
      "xlsx",
    );
    const zip = await JSZip.loadAsync(base);
    const sheetXml = await zip
      .file("xl/worksheets/sheet1.xml")!
      .async("string");
    zip.file(
      "xl/worksheets/sheet1.xml",
      sheetXml.replace(
        /<dimension ref="[^"]+"\/>/,
        '<dimension ref="A1:B200000"/>',
      ),
    );
    const inflated = await zip.generateAsync({ type: "nodebuffer" });

    const { text } = await extractKnowledgeText("inflated.xlsx", inflated);
    expect(text).toBe('## Hoja: Precios\nApto,Precio\n101,"USD 150,000"');
  });

  it("preserves numeric 0, boolean false, and date cells, and rejects empty spreadsheets", async () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ["Piso", "Vendido", "Entrega"],
      [0, false, new Date(Date.UTC(2028, 6, 15))],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, "Datos");
    const typed = Buffer.from(
      XLSX.write(wb, { type: "buffer", bookType: "xlsx" }),
    );
    const { text } = await extractKnowledgeText("datos.xlsx", typed);
    expect(text).toMatch(/^## Hoja: Datos\nPiso,Vendido,Entrega\n0,FALSE,/);

    const blank = makeSpreadsheet(
      [
        [" ", "\t"],
        ["\n", ""],
      ],
      "xlsx",
    );
    expect(await extractionError("vacio.xlsx", blank)).toBe("empty_text");
  });

  it("ignores hidden and very hidden sheets in spreadsheets", async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["Unidad", "Precio"],
        ["101", "USD 150.000"],
      ]),
      "Disponibles",
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["Unidad", "Precio"],
        ["999", "USD 99.000"],
      ]),
      "Oculta",
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["Nota", "Valor"],
        ["Margen interno", "42%"],
      ]),
      "MuyOculta",
    );
    wb.Workbook = {
      Sheets: [{ Hidden: 0 }, { Hidden: 1 }, { Hidden: 2 }],
    };
    const data = Buffer.from(
      XLSX.write(wb, { type: "buffer", bookType: "xlsx" }),
    );
    const { text } = await extractKnowledgeText("lista.xlsx", data);
    expect(text).toBe("## Hoja: Disponibles\nUnidad,Precio\n101,USD 150.000");
    expect(text).not.toContain("Oculta");
    expect(text).not.toContain("999");
    expect(text).not.toContain("MuyOculta");
    expect(text).not.toContain("Margen interno");

    // If every sheet is hidden, no text is extracted.
    const allHidden = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      allHidden,
      XLSX.utils.aoa_to_sheet([["Solo oculta"]]),
      "Borrador",
    );
    allHidden.Workbook = { Sheets: [{ Hidden: 1 }] };
    const hiddenBuf = Buffer.from(
      XLSX.write(allHidden, { type: "buffer", bookType: "xlsx" }),
    );
    expect(await extractionError("ocultas.xlsx", hiddenBuf)).toBe("empty_text");
  });

  it("reads PowerPoint slides in order", async () => {
    const data = await makePptx([
      ["Proyecto Rambla", "Desde USD 129.000"],
      ["Amenities: piscina"],
    ]);
    const result = await extractKnowledgeText("presentacion.pptx", data);
    expect(result.text).toBe(
      "Proyecto Rambla\nDesde USD 129.000\n\nAmenities: piscina",
    );
  });

  it("reads OpenDocument text", async () => {
    const result = await extractKnowledgeText(
      "notas.odt",
      await makeOdt(["Uno", "Dos &amp; tres"]),
    );
    expect(result.text).toBe("Uno\nDos & tres");
  });

  it("reads CSV, Markdown, text, and JSON as text", async () => {
    expect(
      (await extractKnowledgeText("a.csv", Buffer.from("a;b\n1;2\n"))).text,
    ).toBe("a;b\n1;2");
    expect(
      (await extractKnowledgeText("a.md", Buffer.from("# Título\n\n\n\nTexto")))
        .text,
    ).toBe("# Título\n\nTexto");
    expect(
      (await extractKnowledgeText("a.TXT", Buffer.from("hola"))).format,
    ).toBe("txt");
    expect(
      (await extractKnowledgeText("a.json", Buffer.from('{"precio": 1}'))).text,
    ).toBe('{"precio": 1}');
  });

  it("strips HTML down to its text", async () => {
    const html =
      "<html><head><title>x</title></head><body><script>alert(1)</script><p>Precio&nbsp;desde</p><p>USD 1</p></body></html>";
    expect(
      (await extractKnowledgeText("pagina.html", Buffer.from(html))).text,
    ).toBe("Precio desde\nUSD 1");
  });

  it("rejects formats it does not support", async () => {
    expect(await extractionError("video.mp4", Buffer.from("mp4"))).toBe(
      "unsupported_format",
    );
  });

  it("rejects files whose bytes do not match the extension", async () => {
    expect(
      await extractionError("precios.xlsx", Buffer.from("not a zip")),
    ).toBe("corrupt_file");
    expect(await extractionError("viejo.doc", Buffer.from("not ole"))).toBe(
      "corrupt_file",
    );
    expect(await extractionError("ficha.pdf", Buffer.from("hello"))).toBe(
      "corrupt_file",
    );
  });

  it("rejects a broken archive", async () => {
    const broken = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from("garbage"),
    ]);
    expect(await extractionError("faq.docx", broken)).toBe("corrupt_file");
  });

  it("rejects empty text files", async () => {
    expect(await extractionError("vacio.txt", Buffer.from("  \n\n "))).toBe(
      "empty_text",
    );
  });
});

describe("decodeText", () => {
  it("handles Windows-1252 files saved by Excel or Notepad", () => {
    expect(decodeText(Buffer.from("Año;Precio\nPeñarol;100", "latin1"))).toBe(
      "Año;Precio\nPeñarol;100",
    );
  });

  it("handles UTF-8 with a BOM and UTF-16", () => {
    expect(
      decodeText(
        Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("señal")]),
      ),
    ).toBe("señal");
    expect(
      decodeText(
        Buffer.concat([
          Buffer.from([0xff, 0xfe]),
          Buffer.from("año", "utf16le"),
        ]),
      ),
    ).toBe("año");
  });
});

describe("htmlToText", () => {
  it("turns table cells and line breaks into readable text", () => {
    expect(
      htmlToText("<table><tr><td>A</td><td>B</td></tr></table>line<br>two"),
    ).toContain(" | A | B");
  });
});
