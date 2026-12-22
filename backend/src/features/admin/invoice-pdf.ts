import PDFDocument from "pdfkit";

export type InvoicePdfItem = {
  description: string;
  periodLabel: string;
  amountFormatted: string;
};

export type InvoicePdfData = {
  number: string;
  status: "issued" | "voided";
  issueDateLabel: string;
  dueDateLabel: string | null;
  voidedAtLabel: string | null;
  voidReason: string | null;
  recipientName: string;
  issuerName: string;
  issuerEmail: string | null;
  issuerPhone: string | null;
  issuerAddress: string | null;
  paymentDetails: string | null;
  footerNotes: string | null;
  notes: string | null;
  totalFormatted: string;
  items: InvoicePdfItem[];
};

const MARGIN_X = 48;
const MARGIN_TOP = 48;
const MARGIN_BOTTOM = 52;

const COLORS = {
  ink: "#0f172a",
  body: "#334155",
  muted: "#64748b",
  border: "#e2e8f0",
  borderStrong: "#cbd5e1",
  surface: "#f8fafc",
  danger: "#dc2626",
  dangerDark: "#991b1b",
  dangerBg: "#fef2f2",
  dangerBorder: "#fecaca",
} as const;

function drawVoidWatermark(doc: PDFKit.PDFDocument): void {
  const cx = doc.page.width / 2;
  const cy = doc.page.height / 2;
  doc.save();
  doc.rotate(-35, { origin: [cx, cy] });
  doc
    .fillOpacity(0.1)
    .fillColor(COLORS.danger)
    .font("Helvetica-Bold")
    .fontSize(78)
    .text("ANULADA", cx - 220, cy - 40, {
      width: 440,
      align: "center",
      lineBreak: false,
    });
  doc.restore();
  doc.fillOpacity(1);
}

/**
 * Pure PDF renderer for LeadScope commercial client invoices (A4, Spanish typography).
 * Contains zero Express or Prisma dependencies.
 */
export async function renderInvoicePdf(data: InvoicePdfData): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      bufferPages: true,
      margins: {
        top: MARGIN_TOP,
        bottom: MARGIN_BOTTOM,
        left: MARGIN_X,
        right: MARGIN_X,
      },
      info: {
        Title: `Factura ${data.number}`,
        Author: data.issuerName,
      },
    });

    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const pageWidth = doc.page.width;
    const contentWidth = pageWidth - MARGIN_X * 2;
    const maxY = () => doc.page.height - MARGIN_BOTTOM;

    const addNewPage = (): number => {
      doc.addPage();
      return MARGIN_TOP;
    };

    // --- Header ---
    const leftColWidth = 275;
    const rightColX = MARGIN_X + leftColWidth + 20;
    const rightColWidth = contentWidth - leftColWidth - 20;

    let leftY = MARGIN_TOP;
    doc
      .font("Helvetica-Bold")
      .fontSize(18)
      .fillColor(COLORS.ink)
      .text(data.issuerName, MARGIN_X, leftY, { width: leftColWidth });
    leftY = doc.y + 4;

    const issuerLines: string[] = [];
    if (data.issuerEmail) issuerLines.push(data.issuerEmail);
    if (data.issuerPhone) issuerLines.push(data.issuerPhone);
    if (data.issuerAddress) issuerLines.push(data.issuerAddress);

    if (issuerLines.length > 0) {
      doc.font("Helvetica").fontSize(9.5).fillColor(COLORS.muted);
      for (const line of issuerLines) {
        doc.text(line, MARGIN_X, leftY, { width: leftColWidth, lineGap: 2 });
        leftY = doc.y + 2;
      }
    }

    let rightY = MARGIN_TOP;
    doc
      .font("Helvetica-Bold")
      .fontSize(9)
      .fillColor(COLORS.muted)
      .text("FACTURA", rightColX, rightY, {
        width: rightColWidth,
        align: "right",
        characterSpacing: 1.2,
      });
    rightY = doc.y + 3;

    doc
      .font("Helvetica-Bold")
      .fontSize(16)
      .fillColor(COLORS.ink)
      .text(data.number, rightColX, rightY, {
        width: rightColWidth,
        align: "right",
      });
    rightY = doc.y + 6;

    if (data.status === "voided") {
      const badgeW = 76;
      const badgeH = 18;
      const badgeX = MARGIN_X + contentWidth - badgeW;
      doc
        .roundedRect(badgeX, rightY, badgeW, badgeH, 3)
        .fillAndStroke(COLORS.dangerBg, COLORS.dangerBorder);
      doc
        .font("Helvetica-Bold")
        .fontSize(8.5)
        .fillColor(COLORS.danger)
        .text("ANULADA", badgeX, rightY + 4.5, {
          width: badgeW,
          align: "center",
          lineBreak: false,
        });
      rightY += badgeH + 8;
    }

    doc
      .font("Helvetica")
      .fontSize(9)
      .fillColor(COLORS.body)
      .text(`Fecha de emisión: ${data.issueDateLabel}`, rightColX, rightY, {
        width: rightColWidth,
        align: "right",
      });
    rightY = doc.y + 2;

    if (data.dueDateLabel) {
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(COLORS.body)
        .text(`Vencimiento: ${data.dueDateLabel}`, rightColX, rightY, {
          width: rightColWidth,
          align: "right",
        });
      rightY = doc.y + 2;
    }

    let y = Math.max(leftY, rightY) + 18;

    // Divider
    doc
      .moveTo(MARGIN_X, y)
      .lineTo(MARGIN_X + contentWidth, y)
      .lineWidth(1)
      .strokeColor(COLORS.border)
      .stroke();
    y += 18;

    // --- Voided callout ---
    if (data.status === "voided") {
      const detailParts: string[] = [];
      if (data.voidedAtLabel) {
        detailParts.push(`Anulada el ${data.voidedAtLabel}.`);
      }
      if (data.voidReason) {
        detailParts.push(`Motivo: ${data.voidReason}`);
      }
      const detailText =
        detailParts.join(" ") || "Esta factura fue anulada y no tiene validez.";

      doc.font("Helvetica").fontSize(9);
      const detailHeight = doc.heightOfString(detailText, {
        width: contentWidth - 24,
      });
      const boxHeight = 28 + detailHeight;
      if (y + boxHeight > maxY()) {
        y = addNewPage();
      }

      doc
        .roundedRect(MARGIN_X, y, contentWidth, boxHeight, 4)
        .fillAndStroke(COLORS.dangerBg, COLORS.dangerBorder);
      doc
        .font("Helvetica-Bold")
        .fontSize(9)
        .fillColor(COLORS.dangerDark)
        .text("FACTURA ANULADA", MARGIN_X + 12, y + 9, {
          width: contentWidth - 24,
        });
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor(COLORS.dangerDark)
        .text(detailText, MARGIN_X + 12, y + 22, {
          width: contentWidth - 24,
        });
      y += boxHeight + 18;
    }

    // --- Bill To ---
    doc.font("Helvetica-Bold").fontSize(12);
    const recipientHeight = doc.heightOfString(data.recipientName, {
      width: contentWidth,
    });
    if (y + 16 + recipientHeight > maxY()) {
      y = addNewPage();
    }

    doc
      .font("Helvetica-Bold")
      .fontSize(8.5)
      .fillColor(COLORS.muted)
      .text("FACTURADO A", MARGIN_X, y, {
        width: contentWidth,
        characterSpacing: 0.8,
      });
    y = doc.y + 4;

    doc
      .font("Helvetica-Bold")
      .fontSize(12)
      .fillColor(COLORS.ink)
      .text(data.recipientName, MARGIN_X, y, { width: contentWidth });
    y = doc.y + 22;

    // --- Line Items Table ---
    const colDescX = MARGIN_X + 10;
    const colDescW = 262;
    const colPeriodX = colDescX + colDescW + 12;
    const colPeriodW = 105;
    const colAmountX = colPeriodX + colPeriodW + 8;
    const colAmountW = MARGIN_X + contentWidth - 10 - colAmountX;

    const drawTableHeader = (startY: number): number => {
      const headerH = 26;
      doc.rect(MARGIN_X, startY, contentWidth, headerH).fill(COLORS.surface);
      doc
        .moveTo(MARGIN_X, startY)
        .lineTo(MARGIN_X + contentWidth, startY)
        .lineWidth(0.75)
        .strokeColor(COLORS.border)
        .stroke();
      doc
        .moveTo(MARGIN_X, startY + headerH)
        .lineTo(MARGIN_X + contentWidth, startY + headerH)
        .lineWidth(0.75)
        .strokeColor(COLORS.borderStrong)
        .stroke();

      doc.font("Helvetica-Bold").fontSize(8.5).fillColor(COLORS.muted);
      doc.text("DESCRIPCIÓN", colDescX, startY + 9, {
        width: colDescW,
        lineBreak: false,
      });
      doc.text("PERÍODO", colPeriodX, startY + 9, {
        width: colPeriodW,
        lineBreak: false,
      });
      doc.text("IMPORTE", colAmountX, startY + 9, {
        width: colAmountW,
        align: "right",
        lineBreak: false,
      });

      return startY + headerH;
    };

    const measureItemRowHeight = (item: InvoicePdfItem): number => {
      doc.font("Helvetica").fontSize(9.5);
      const descH = doc.heightOfString(item.description, {
        width: colDescW,
        lineGap: 2,
      });
      const periodH = doc.heightOfString(item.periodLabel, {
        width: colPeriodW,
      });
      return Math.max(descH, periodH, 14) + 18;
    };

    const firstItem = data.items[0];
    if (firstItem) {
      const firstRowH = measureItemRowHeight(firstItem);
      if (y + 26 + firstRowH > maxY() - 24) {
        y = addNewPage();
      }
    } else if (y + 26 > maxY() - 24) {
      y = addNewPage();
    }

    y = drawTableHeader(y);

    for (const item of data.items) {
      const rowH = measureItemRowHeight(item);

      if (y + rowH > maxY() - 24) {
        y = addNewPage();
        y = drawTableHeader(y);
      }

      const textY = y + 9;
      doc
        .font("Helvetica")
        .fontSize(9.5)
        .fillColor(COLORS.ink)
        .text(item.description, colDescX, textY, {
          width: colDescW,
          lineGap: 2,
        });
      doc
        .font("Helvetica")
        .fontSize(9.5)
        .fillColor(COLORS.muted)
        .text(item.periodLabel, colPeriodX, textY, {
          width: colPeriodW,
        });
      doc
        .font("Helvetica-Bold")
        .fontSize(9.5)
        .fillColor(COLORS.ink)
        .text(item.amountFormatted, colAmountX, textY, {
          width: colAmountW,
          align: "right",
        });

      y += rowH;
      doc
        .moveTo(MARGIN_X, y)
        .lineTo(MARGIN_X + contentWidth, y)
        .lineWidth(0.5)
        .strokeColor(COLORS.border)
        .stroke();
    }

    y += 18;

    // --- Total Summary Box ---
    const totalBoxW = 230;
    const totalBoxH = 42;
    const totalBoxX = MARGIN_X + contentWidth - totalBoxW;

    if (y + totalBoxH > maxY()) {
      y = addNewPage();
    }

    doc
      .roundedRect(totalBoxX, y, totalBoxW, totalBoxH, 4)
      .fillAndStroke(COLORS.surface, COLORS.borderStrong);

    doc
      .font("Helvetica-Bold")
      .fontSize(9.5)
      .fillColor(COLORS.body)
      .text("Total (USD)", totalBoxX + 14, y + 15, {
        width: 90,
        lineBreak: false,
      });
    doc
      .font("Helvetica-Bold")
      .fontSize(13)
      .fillColor(COLORS.ink)
      .text(data.totalFormatted, totalBoxX + 100, y + 13, {
        width: totalBoxW - 114,
        align: "right",
        lineBreak: false,
      });

    y += totalBoxH + 24;

    // --- Optional Notes ---
    if (data.notes) {
      doc.font("Helvetica").fontSize(9.5);
      const notesH = doc.heightOfString(data.notes, {
        width: contentWidth,
        lineGap: 2,
      });
      if (y + 20 + notesH > maxY()) {
        y = addNewPage();
      }
      doc
        .font("Helvetica-Bold")
        .fontSize(8.5)
        .fillColor(COLORS.muted)
        .text("NOTAS", MARGIN_X, y, {
          width: contentWidth,
          characterSpacing: 0.8,
        });
      y = doc.y + 4;
      doc
        .font("Helvetica")
        .fontSize(9.5)
        .fillColor(COLORS.body)
        .text(data.notes, MARGIN_X, y, {
          width: contentWidth,
          lineGap: 2,
        });
      y = doc.y + 18;
    }

    // --- Optional Payment Details ---
    if (data.paymentDetails) {
      doc.font("Helvetica").fontSize(9.5);
      const payTextH = doc.heightOfString(data.paymentDetails, {
        width: contentWidth - 24,
        lineGap: 2,
      });
      const payBoxH = 34 + payTextH;
      if (y + payBoxH > maxY()) {
        y = addNewPage();
      }
      doc
        .roundedRect(MARGIN_X, y, contentWidth, payBoxH, 4)
        .fillAndStroke(COLORS.surface, COLORS.border);
      doc
        .font("Helvetica-Bold")
        .fontSize(8.5)
        .fillColor(COLORS.muted)
        .text("DATOS DE PAGO", MARGIN_X + 12, y + 10, {
          width: contentWidth - 24,
          characterSpacing: 0.8,
        });
      doc
        .font("Helvetica")
        .fontSize(9.5)
        .fillColor(COLORS.body)
        .text(data.paymentDetails, MARGIN_X + 12, y + 24, {
          width: contentWidth - 24,
          lineGap: 2,
        });
      y += payBoxH + 18;
    }

    // --- Optional Footer Notes ---
    if (data.footerNotes) {
      doc.font("Helvetica").fontSize(8.5);
      const footerH = doc.heightOfString(data.footerNotes, {
        width: contentWidth,
        lineGap: 2,
      });
      if (y + 16 + footerH > maxY()) {
        y = addNewPage();
      }
      doc
        .moveTo(MARGIN_X, y)
        .lineTo(MARGIN_X + contentWidth, y)
        .lineWidth(0.5)
        .strokeColor(COLORS.border)
        .stroke();
      y += 10;
      doc
        .font("Helvetica")
        .fontSize(8.5)
        .fillColor(COLORS.muted)
        .text(data.footerNotes, MARGIN_X, y, {
          width: contentWidth,
          lineGap: 2,
        });
    }

    if (data.status === "voided") {
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        drawVoidWatermark(doc);
      }
    }

    doc.end();
  });
}
