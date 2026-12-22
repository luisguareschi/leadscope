import request from "supertest";
import { extractText as extractPdfText } from "unpdf";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import {
  createCompany,
  createTestContext,
  resetDb,
  testDb,
  type TestContext,
} from "../support/harness.js";

const db = testDb();
const NOW = new Date("2026-12-17T15:00:00.000Z");

let ctx: TestContext;
let app: ReturnType<typeof createApp>;
let altamiraId: string;
let pasoRealId: string;

const admin = { Authorization: "Bearer dev:admin@example.com" };
const operator = { Authorization: "Bearer dev:vicky@altamira.uy" };

function binaryParser(
  res: request.Response,
  callback: (err: Error | null, body: Buffer) => void,
): void {
  const chunks: Buffer[] = [];
  res.on("data", (chunk: Buffer | string) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  });
  res.on("end", () => callback(null, Buffer.concat(chunks)));
  res.on("error", (err: Error) => callback(err, Buffer.alloc(0)));
}

async function readPdfPages(buffer: Buffer): Promise<string[]> {
  const { text } = await extractPdfText(new Uint8Array(buffer), {
    mergePages: false,
  });
  return text;
}

async function readPdfText(buffer: Buffer): Promise<string> {
  return (await readPdfPages(buffer)).join("\n");
}

beforeEach(async () => {
  await resetDb();
  altamiraId = (
    await createCompany(db, {
      slug: "altamira",
      name: "Altamira Uruguay",
      secrets: {},
    })
  ).id;
  pasoRealId = (
    await createCompany(db, {
      slug: "paso-real",
      name: "Paso Real Logistics",
      hubspotEnabled: false,
      secrets: {},
    })
  ).id;

  await db.operator.create({
    data: {
      companyId: altamiraId,
      email: "vicky@altamira.uy",
      supabaseUserId: "uid-vicky",
    },
  });

  ctx = createTestContext({
    env: { PLATFORM_ADMIN_EMAILS: "admin@example.com" },
    now: () => NOW,
  });
  app = createApp(ctx);
});

describe("superadmin authorization on billing settings and invoices", () => {
  it("refuses non-admin operators with 403 across all new endpoints", async () => {
    const endpoints: Array<["get" | "post" | "put", string]> = [
      ["get", "/internal/admin/billing/settings"],
      ["put", "/internal/admin/billing/settings"],
      ["get", "/internal/admin/billing/invoices"],
      ["post", "/internal/admin/billing/invoices"],
      ["get", "/internal/admin/billing/invoices/inv_nonexistent"],
      ["post", "/internal/admin/billing/invoices/inv_nonexistent/void"],
      ["get", "/internal/admin/billing/invoices/inv_nonexistent/pdf"],
    ];

    for (const [method, path] of endpoints) {
      const res = await request(app)[method](path).set(operator).expect(403);
      expect(res.body.error.code).toBe("forbidden");
    }
  });
});

describe("platform billing settings", () => {
  it("returns default settings before any row exists, updates settings, and records audit", async () => {
    const initial = await request(app)
      .get("/internal/admin/billing/settings")
      .set(admin)
      .expect(200);

    expect(initial.body.settings).toEqual({
      issuerName: "LeadScope",
      issuerEmail: null,
      issuerPhone: null,
      issuerAddress: null,
      paymentDetails: null,
      footerNotes: null,
      invoicePrefix: "FAC",
      updatedAt: null,
    });

    const updated = await request(app)
      .put("/internal/admin/billing/settings")
      .set(admin)
      .send({
        issuerName: "LeadScope Software",
        issuerEmail: "facturacion@leadscope.io",
        issuerPhone: "   ",
        issuerAddress: "Av. Rivera 2100, Montevideo",
        paymentDetails: "Banco Itaú USD — Cuenta 1234567",
        footerNotes: "Documento comercial no fiscal.",
        invoicePrefix: "fac",
      })
      .expect(200);

    expect(updated.body.settings).toMatchObject({
      issuerName: "LeadScope Software",
      issuerEmail: "facturacion@leadscope.io",
      issuerPhone: null,
      issuerAddress: "Av. Rivera 2100, Montevideo",
      paymentDetails: "Banco Itaú USD — Cuenta 1234567",
      footerNotes: "Documento comercial no fiscal.",
      invoicePrefix: "FAC",
    });
    expect(updated.body.settings.updatedAt).not.toBeNull();

    const audit = await request(app)
      .get("/internal/admin/audit")
      .set(admin)
      .expect(200);

    expect(audit.body.entries[0]).toMatchObject({
      companyId: null,
      companySlug: "platform",
      adminEmail: "admin@example.com",
      action: "PUT /internal/admin/billing/settings",
    });
  });
});

describe("client invoices lifecycle, grouping, validation, voiding, and PDF", () => {
  beforeEach(async () => {
    await request(app)
      .put(`/internal/admin/companies/${altamiraId}/billing`)
      .set(admin)
      .send({
        monthlyFeeCents: 50_000,
        billingDay: 10,
        billingStartMonth: "2026-12",
        status: "active",
        anthropicPaidByPlatform: true,
      })
      .expect(200);

    await request(app)
      .put("/internal/admin/billing/settings")
      .set(admin)
      .send({
        issuerName: "LeadScope Studio",
        issuerEmail: "billing@leadscope.io",
        issuerPhone: "+34 695 40 3932",
        issuerAddress: "Montevideo, Uruguay",
        paymentDetails: "Transferencia bancaria USD — Cuenta 987654321",
        footerNotes: "Gracias por confiar en LeadScope.",
        invoicePrefix: "FAC",
      })
      .expect(200);

    // 1M input + 2M output on claude-haiku-4-5 = $11.00 = 1100 cents.
    await db.llmUsage.create({
      data: {
        companyId: altamiraId,
        model: "claude-haiku-4-5",
        inputTokens: 1_000_000,
        outputTokens: 2_000_000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        latencyMs: 40,
        createdAt: new Date("2026-12-10T15:00:00.000Z"),
      },
    });
  });

  it("creates single and grouped invoices with sequential numbering, enforces invariants, voids cleanly, and renders valid PDFs", async () => {
    // 1. Create invoice from a single synthetic subscription charge.
    const firstRes = await request(app)
      .post("/internal/admin/billing/invoices")
      .set(admin)
      .send({
        companyId: altamiraId,
        charges: [{ type: "expected", month: "2026-12", kind: "subscription" }],
        notes: "Abono correspondiente a diciembre.",
      })
      .expect(201);

    const firstInvoice = firstRes.body.invoice;
    expect(firstInvoice).toMatchObject({
      companyId: altamiraId,
      companyName: "Altamira Uruguay",
      companySlug: "altamira",
      number: "FAC-2026-0001",
      status: "issued",
      recipientName: "Altamira Uruguay",
      issuerName: "LeadScope Studio",
      issuerEmail: "billing@leadscope.io",
      paymentDetails: "Transferencia bancaria USD — Cuenta 987654321",
      footerNotes: "Gracias por confiar en LeadScope.",
      notes: "Abono correspondiente a diciembre.",
      totalCents: 50_000,
      createdByEmail: "admin@example.com",
      voidedAt: null,
      voidReason: null,
    });
    expect(firstInvoice.items).toHaveLength(1);
    expect(firstInvoice.items[0]).toMatchObject({
      sortOrder: 0,
      description: "Abono mensual",
      periodMonth: "2026-12",
      amountCents: 50_000,
    });
    const subChargeId = firstInvoice.items[0].chargeId as string;
    expect(subChargeId).toBeTruthy();
    expect(firstInvoice.linkedChargeIds).toEqual([subChargeId]);

    // Materialized charge reflects invoice in GET /billing and GET /companies/:id.
    const billingRes = await request(app)
      .get("/internal/admin/billing?month=2026-12")
      .set(admin)
      .expect(200);
    const subChargeInBilling = billingRes.body.charges.find(
      (c: { id: string | null }) => c.id === subChargeId,
    );
    expect(subChargeInBilling).toMatchObject({
      id: subChargeId,
      synthetic: false,
      amountCents: 50_000,
      invoice: {
        id: firstInvoice.id,
        number: "FAC-2026-0001",
        status: "issued",
      },
    });

    const detailRes = await request(app)
      .get(`/internal/admin/companies/${altamiraId}`)
      .set(admin)
      .expect(200);
    expect(detailRes.body.invoices).toHaveLength(1);
    expect(detailRes.body.invoices[0].number).toBe("FAC-2026-0001");
    const subChargeInDetail = detailRes.body.charges.find(
      (c: { id: string | null }) => c.id === subChargeId,
    );
    expect(subChargeInDetail.invoice).toEqual({
      id: firstInvoice.id,
      number: "FAC-2026-0001",
      status: "issued",
    });

    // 2. Reject duplicate invoicing, deleting, and waiving of invoiced charge.
    await request(app)
      .post("/internal/admin/billing/invoices")
      .set(admin)
      .send({
        companyId: altamiraId,
        charges: [{ type: "persisted", chargeId: subChargeId }],
      })
      .expect(409);

    await request(app)
      .post("/internal/admin/billing/invoices")
      .set(admin)
      .send({
        companyId: altamiraId,
        charges: [{ type: "expected", month: "2026-12", kind: "subscription" }],
      })
      .expect(409);

    await request(app)
      .delete(`/internal/admin/billing/charges/${subChargeId}`)
      .set(admin)
      .expect(409);

    await request(app)
      .patch(`/internal/admin/billing/charges/${subChargeId}`)
      .set(admin)
      .send({ status: "waived" })
      .expect(409);

    // 3. Reject waived charge and cross-company charge.
    const waivedCharge = (
      await request(app)
        .post("/internal/admin/billing/charges")
        .set(admin)
        .send({
          companyId: altamiraId,
          month: "2026-12",
          kind: "one_time",
          description: "Ajuste bonificado",
          amountCents: 5_000,
          status: "waived",
        })
        .expect(201)
    ).body.charge;

    await request(app)
      .post("/internal/admin/billing/invoices")
      .set(admin)
      .send({
        companyId: altamiraId,
        charges: [{ type: "persisted", chargeId: waivedCharge.id }],
      })
      .expect(400);

    const otherCompanyCharge = (
      await request(app)
        .post("/internal/admin/billing/charges")
        .set(admin)
        .send({
          companyId: pasoRealId,
          month: "2026-12",
          kind: "one_time",
          description: "Setup Paso Real",
          amountCents: 20_000,
          status: "pending",
        })
        .expect(201)
    ).body.charge;

    await request(app)
      .post("/internal/admin/billing/invoices")
      .set(admin)
      .send({
        companyId: altamiraId,
        charges: [{ type: "persisted", chargeId: otherCompanyCharge.id }],
      })
      .expect(404);

    // 4. Create grouped invoice combining persisted one-time + synthetic Anthropic reimbursement.
    const setupCharge = (
      await request(app)
        .post("/internal/admin/billing/charges")
        .set(admin)
        .send({
          companyId: altamiraId,
          month: "2026-12",
          kind: "one_time",
          description: "Configuración inicial",
          amountCents: 15_000,
          status: "pending",
        })
        .expect(201)
    ).body.charge;

    const secondRes = await request(app)
      .post("/internal/admin/billing/invoices")
      .set(admin)
      .send({
        companyId: altamiraId,
        recipientName: "Altamira Desarrollos S.A.",
        charges: [
          {
            type: "persisted",
            chargeId: setupCharge.id,
            description: "Implementación WhatsApp asistido",
          },
          {
            type: "expected",
            month: "2026-12",
            kind: "anthropic_reimbursement",
            description: "Reembolso API Anthropic — Dic 2026",
          },
        ],
      })
      .expect(201);

    const secondInvoice = secondRes.body.invoice;
    expect(secondInvoice).toMatchObject({
      number: "FAC-2026-0002",
      recipientName: "Altamira Desarrollos S.A.",
      totalCents: 16_100, // 15_000 + 1_100
      status: "issued",
    });
    expect(secondInvoice.items).toHaveLength(2);
    expect(secondInvoice.items[0]).toMatchObject({
      sortOrder: 0,
      chargeId: setupCharge.id,
      description: "Implementación WhatsApp asistido",
      periodMonth: "2026-12",
      amountCents: 15_000,
    });
    expect(secondInvoice.items[1]).toMatchObject({
      sortOrder: 1,
      description: "Reembolso API Anthropic — Dic 2026",
      periodMonth: "2026-12",
      amountCents: 1_100,
    });
    expect(secondInvoice.linkedChargeIds).toHaveLength(2);

    // 5. List & get invoices with filters.
    const listAll = await request(app)
      .get("/internal/admin/billing/invoices?month=2026-12&status=issued")
      .set(admin)
      .expect(200);
    expect(
      listAll.body.invoices.map((i: { number: string }) => i.number),
    ).toEqual(["FAC-2026-0002", "FAC-2026-0001"]);

    const singleGet = await request(app)
      .get(`/internal/admin/billing/invoices/${secondInvoice.id}`)
      .set(admin)
      .expect(200);
    expect(singleGet.body.invoice.number).toBe("FAC-2026-0002");

    // 6. PDF generation before voiding (inline & attachment download).
    const pdfRes = await request(app)
      .get(`/internal/admin/billing/invoices/${secondInvoice.id}/pdf`)
      .set(admin)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);

    expect(pdfRes.headers["content-type"]).toContain("application/pdf");
    expect(pdfRes.headers["cache-control"]).toBe("private, no-store");
    expect(pdfRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(pdfRes.headers["content-disposition"]).toMatch(
      /^inline; filename="FAC-2026-0002\.pdf"/,
    );

    const pdfBuf = pdfRes.body as Buffer;
    expect(pdfBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    const pdfText = await readPdfText(pdfBuf);
    expect(pdfText).toContain("LeadScope Studio");
    expect(pdfText).toContain("FAC-2026-0002");
    expect(pdfText).toContain("Altamira Desarrollos S.A.");
    expect(pdfText).toContain("Implementación WhatsApp asistido");
    expect(pdfText).toContain("Reembolso API Anthropic — Dic 2026");
    expect(pdfText).toContain("USD 161.00");
    expect(pdfText).toContain("Transferencia bancaria USD — Cuenta 987654321");
    expect(pdfText).not.toContain("ANULADA");

    const pdfDownloadRes = await request(app)
      .get(
        `/internal/admin/billing/invoices/${secondInvoice.id}/pdf?download=1`,
      )
      .set(admin)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    expect(pdfDownloadRes.headers["content-disposition"]).toMatch(
      /^attachment; filename="FAC-2026-0002\.pdf"/,
    );

    // 7. Void first invoice, reject double void, verify snapshot kept & charge freed.
    const voidRes = await request(app)
      .post(`/internal/admin/billing/invoices/${firstInvoice.id}/void`)
      .set(admin)
      .send({ reason: "Razón social corregida" })
      .expect(200);

    expect(voidRes.body.invoice).toMatchObject({
      id: firstInvoice.id,
      number: "FAC-2026-0001",
      status: "voided",
      voidReason: "Razón social corregida",
      linkedChargeIds: [],
    });
    expect(voidRes.body.invoice.voidedAt).not.toBeNull();
    expect(voidRes.body.invoice.items).toHaveLength(1);
    expect(voidRes.body.invoice.items[0].description).toBe("Abono mensual");

    // Double void returns 409.
    await request(app)
      .post(`/internal/admin/billing/invoices/${firstInvoice.id}/void`)
      .set(admin)
      .send({ reason: "Otra vez" })
      .expect(409);

    // PDF of voided invoice contains ANULADA + reason.
    const voidedPdfRes = await request(app)
      .get(`/internal/admin/billing/invoices/${firstInvoice.id}/pdf`)
      .set(admin)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    const voidedPdfText = await readPdfText(voidedPdfRes.body as Buffer);
    expect(voidedPdfText).toContain("ANULADA");
    expect(voidedPdfText).toContain("Razón social corregida");

    // Freed charge can now be re-invoiced as FAC-2026-0003.
    const thirdRes = await request(app)
      .post("/internal/admin/billing/invoices")
      .set(admin)
      .send({
        companyId: altamiraId,
        charges: [{ type: "persisted", chargeId: subChargeId }],
      })
      .expect(201);
    expect(thirdRes.body.invoice.number).toBe("FAC-2026-0003");
    expect(thirdRes.body.invoice.linkedChargeIds).toEqual([subChargeId]);

    // Status filter works for voided vs issued.
    const voidedList = await request(app)
      .get("/internal/admin/billing/invoices?status=voided")
      .set(admin)
      .expect(200);
    expect(
      voidedList.body.invoices.map((i: { number: string }) => i.number),
    ).toEqual(["FAC-2026-0001"]);

    // Audit recorded invoice creation and voiding scoped to Altamira.
    const auditRes = await request(app)
      .get(`/internal/admin/audit?companyId=${altamiraId}`)
      .set(admin)
      .expect(200);
    const actions = auditRes.body.entries.map(
      (e: { action: string }) => e.action,
    );
    expect(actions).toContain("POST /internal/admin/billing/invoices");
    expect(actions).toContain(
      `POST /internal/admin/billing/invoices/${firstInvoice.id}/void`,
    );
  });

  it("handles concurrent invoice creation for the same charge and across companies without races or unique violations", async () => {
    const sharedCharge = (
      await request(app)
        .post("/internal/admin/billing/charges")
        .set(admin)
        .send({
          companyId: altamiraId,
          month: "2026-12",
          kind: "one_time",
          description: "Integración CRM",
          amountCents: 12_000,
          status: "pending",
        })
        .expect(201)
    ).body.charge;

    // Two concurrent requests targeting the exact same charge: one succeeds, one gets 409.
    const sameChargeResults = await Promise.all([
      request(app)
        .post("/internal/admin/billing/invoices")
        .set(admin)
        .send({
          companyId: altamiraId,
          charges: [{ type: "persisted", chargeId: sharedCharge.id }],
        }),
      request(app)
        .post("/internal/admin/billing/invoices")
        .set(admin)
        .send({
          companyId: altamiraId,
          charges: [{ type: "persisted", chargeId: sharedCharge.id }],
        }),
    ]);

    expect(sameChargeResults.map((r) => r.status).sort()).toEqual([201, 409]);

    const otherChargeA = (
      await request(app)
        .post("/internal/admin/billing/charges")
        .set(admin)
        .send({
          companyId: altamiraId,
          month: "2026-12",
          kind: "one_time",
          description: "Soporte Altamira",
          amountCents: 10_000,
          status: "pending",
        })
        .expect(201)
    ).body.charge;

    const otherChargeB = (
      await request(app)
        .post("/internal/admin/billing/charges")
        .set(admin)
        .send({
          companyId: pasoRealId,
          month: "2026-12",
          kind: "one_time",
          description: "Soporte Paso Real",
          amountCents: 18_000,
          status: "pending",
        })
        .expect(201)
    ).body.charge;

    // Two concurrent invoices across different companies in the same year both succeed with sequential numbers.
    const crossCompanyResults = await Promise.all([
      request(app)
        .post("/internal/admin/billing/invoices")
        .set(admin)
        .send({
          companyId: altamiraId,
          charges: [{ type: "persisted", chargeId: otherChargeA.id }],
        }),
      request(app)
        .post("/internal/admin/billing/invoices")
        .set(admin)
        .send({
          companyId: pasoRealId,
          charges: [{ type: "persisted", chargeId: otherChargeB.id }],
        }),
    ]);

    expect(crossCompanyResults.map((r) => r.status)).toEqual([201, 201]);
    expect(
      crossCompanyResults.map((r) => r.body.invoice.number as string).sort(),
    ).toEqual(["FAC-2026-0002", "FAC-2026-0003"]);
  });

  it("normalizes UTC-midnight issueDate across year rollover and rejects out-of-range years with 400", async () => {
    const res = await request(app)
      .post("/internal/admin/billing/invoices")
      .set(admin)
      .send({
        companyId: altamiraId,
        charges: [{ type: "expected", month: "2026-12", kind: "subscription" }],
        issueDate: "2027-01-01T00:00:00.000Z",
      })
      .expect(201);

    const invoice = res.body.invoice;
    expect(invoice.number).toBe("FAC-2027-0001");

    const janList = await request(app)
      .get("/internal/admin/billing/invoices?month=2027-01")
      .set(admin)
      .expect(200);
    expect(janList.body.invoices.map((i: { id: string }) => i.id)).toContain(
      invoice.id,
    );

    const decList = await request(app)
      .get("/internal/admin/billing/invoices?month=2026-12")
      .set(admin)
      .expect(200);
    expect(
      decList.body.invoices.map((i: { id: string }) => i.id),
    ).not.toContain(invoice.id);

    const pdfRes = await request(app)
      .get(`/internal/admin/billing/invoices/${invoice.id}/pdf`)
      .set(admin)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    const pdfText = await readPdfText(pdfRes.body as Buffer);
    expect(pdfText).toContain("FAC-2027-0001");
    expect(pdfText).toContain("01/01/2027");

    // Out-of-range dates (3-digit, 4-digit > 2199, 5-digit ISO) return 400, never 500.
    for (const badDate of [
      "0206-12-22",
      "9999-01-01",
      "0206-12-22T00:00:00.000Z",
      "+010000-01-01T00:00:00.000Z",
    ]) {
      const badRes = await request(app)
        .post("/internal/admin/billing/invoices")
        .set(admin)
        .send({
          companyId: altamiraId,
          charges: [
            {
              type: "expected",
              month: "2026-12",
              kind: "anthropic_reimbursement",
            },
          ],
          issueDate: badDate,
        })
        .expect(400);
      expect(badRes.body.error.code).toBe("invalid_input");
      expect(badRes.body.error.message).toContain(
        "La fecha debe estar entre los años 2000 y 2199.",
      );
    }
  });

  it("applies updated invoicePrefix to new invoices while preserving prior invoice number and issuer snapshot", async () => {
    const first = (
      await request(app)
        .post("/internal/admin/billing/invoices")
        .set(admin)
        .send({
          companyId: altamiraId,
          charges: [
            { type: "expected", month: "2026-12", kind: "subscription" },
          ],
        })
        .expect(201)
    ).body.invoice;
    expect(first.number).toBe("FAC-2026-0001");
    expect(first.issuerName).toBe("LeadScope Studio");

    await request(app)
      .put("/internal/admin/billing/settings")
      .set(admin)
      .send({
        issuerName: "LeadScope Global LLC",
        issuerEmail: "global@leadscope.io",
        invoicePrefix: "INV",
      })
      .expect(200);

    const second = (
      await request(app)
        .post("/internal/admin/billing/invoices")
        .set(admin)
        .send({
          companyId: altamiraId,
          charges: [
            {
              type: "expected",
              month: "2026-12",
              kind: "anthropic_reimbursement",
            },
          ],
        })
        .expect(201)
    ).body.invoice;
    expect(second.number).toBe("INV-2026-0002");
    expect(second.issuerName).toBe("LeadScope Global LLC");

    const firstPdfRes = await request(app)
      .get(`/internal/admin/billing/invoices/${first.id}/pdf`)
      .set(admin)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    const firstPdfText = await readPdfText(firstPdfRes.body as Buffer);
    expect(firstPdfText).toContain("FAC-2026-0001");
    expect(firstPdfText).toContain("LeadScope Studio");
    expect(firstPdfText).not.toContain("LeadScope Global LLC");
    expect(firstPdfText).not.toContain("INV-2026-0001");
  });

  it("stamps the ANULADA watermark on every page of a multi-page voided PDF", async () => {
    const chargeIds: string[] = [];
    for (let i = 1; i <= 25; i++) {
      const created = (
        await request(app)
          .post("/internal/admin/billing/charges")
          .set(admin)
          .send({
            companyId: altamiraId,
            month: "2026-12",
            kind: "one_time",
            description: `Servicio adicional #${i} — desarrollo e integración de flujo conversacional para seguimiento comercial`,
            amountCents: 1_000 * i,
            status: "pending",
          })
          .expect(201)
      ).body.charge;
      chargeIds.push(created.id);
    }

    const invoice = (
      await request(app)
        .post("/internal/admin/billing/invoices")
        .set(admin)
        .send({
          companyId: altamiraId,
          charges: chargeIds.map((chargeId) => ({
            type: "persisted" as const,
            chargeId,
          })),
          notes: "Factura con múltiples ítems para validar salto de página.",
        })
        .expect(201)
    ).body.invoice;

    await request(app)
      .post(`/internal/admin/billing/invoices/${invoice.id}/void`)
      .set(admin)
      .send({ reason: "Reemisión con detalle agrupado" })
      .expect(200);

    const pdfRes = await request(app)
      .get(`/internal/admin/billing/invoices/${invoice.id}/pdf`)
      .set(admin)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);

    const pages = await readPdfPages(pdfRes.body as Buffer);
    expect(pages.length).toBeGreaterThanOrEqual(2);
    for (const pageText of pages) {
      expect(pageText).toContain("ANULADA");
    }
  });

  it("allows payment status/metadata updates on invoiced charges but blocks amountCents edits", async () => {
    const invoice = (
      await request(app)
        .post("/internal/admin/billing/invoices")
        .set(admin)
        .send({
          companyId: altamiraId,
          charges: [
            { type: "expected", month: "2026-12", kind: "subscription" },
          ],
        })
        .expect(201)
    ).body.invoice;

    const chargeId = invoice.items[0].chargeId as string;

    // Updating status, paymentMethod, and notes succeeds.
    const paidRes = await request(app)
      .patch(`/internal/admin/billing/charges/${chargeId}`)
      .set(admin)
      .send({
        status: "paid",
        paymentMethod: "Transferencia bancaria",
        notes: "Acreditado en Itaú",
      })
      .expect(200);
    expect(paidRes.body.charge).toMatchObject({
      id: chargeId,
      status: "paid",
      paymentMethod: "Transferencia bancaria",
      notes: "Acreditado en Itaú",
      amountCents: 50_000,
    });

    // Changing amountCents via PATCH returns 409.
    const patchAmountRes = await request(app)
      .patch(`/internal/admin/billing/charges/${chargeId}`)
      .set(admin)
      .send({ amountCents: 60_000 })
      .expect(409);
    expect(patchAmountRes.body.error.code).toBe("conflict");

    // Passing the same amountCents via PATCH is allowed.
    await request(app)
      .patch(`/internal/admin/billing/charges/${chargeId}`)
      .set(admin)
      .send({ amountCents: 50_000 })
      .expect(200);

    // Changing amountCents via POST mark-paid returns 409.
    const markPaidAmountRes = await request(app)
      .post(`/internal/admin/billing/companies/${altamiraId}/mark-paid`)
      .set(admin)
      .send({
        month: "2026-12",
        kind: "subscription",
        amountCents: 55_000,
      })
      .expect(409);
    expect(markPaidAmountRes.body.error.code).toBe("conflict");

    // Marking paid without changing amountCents succeeds.
    await request(app)
      .post(`/internal/admin/billing/companies/${altamiraId}/mark-paid`)
      .set(admin)
      .send({
        month: "2026-12",
        kind: "subscription",
        paymentMethod: "Transferencia USD",
      })
      .expect(200);
  });
});
