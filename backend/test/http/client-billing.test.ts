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
const altamiraOp = { Authorization: "Bearer dev:vicky@altamira.uy" };
const multiOp = { Authorization: "Bearer dev:multi@group.uy" };
const outsider = { Authorization: "Bearer dev:outsider@nowhere.uy" };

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

async function readPdfText(buffer: Buffer): Promise<string> {
  const { text } = await extractPdfText(new Uint8Array(buffer), {
    mergePages: false,
  });
  return text.join("\n");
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
  await db.operator.create({
    data: {
      companyId: altamiraId,
      email: "multi@group.uy",
      supabaseUserId: "uid-multi",
      createdAt: new Date("2026-11-01T00:00:00.000Z"),
    },
  });
  await db.operator.create({
    data: {
      companyId: pasoRealId,
      email: "multi@group.uy",
      supabaseUserId: "uid-multi",
      createdAt: new Date("2026-11-02T00:00:00.000Z"),
    },
  });

  ctx = createTestContext({
    env: { PLATFORM_ADMIN_EMAILS: "admin@example.com" },
    now: () => NOW,
  });
  app = createApp(ctx);
});

describe("client billing auth and tenant isolation", () => {
  it("enforces authentication, company access, multi-company switching, and admin support access", async () => {
    // Unauthenticated requests get 401.
    await request(app).get("/internal/billing").expect(401);
    await request(app)
      .get("/internal/billing/invoices/inv_missing/pdf")
      .expect(401);

    // Signed-in user with no operator membership gets 403.
    await request(app).get("/internal/billing").set(outsider).expect(403);

    // Platform admin without X-Company-Id and without an operator row gets 403.
    await request(app).get("/internal/billing").set(admin).expect(403);

    // Regular operator cannot access another company via X-Company-Id.
    const forbiddenSwitch = await request(app)
      .get("/internal/billing")
      .set({ ...altamiraOp, "X-Company-Id": pasoRealId })
      .expect(403);
    expect(forbiddenSwitch.body.error.code).toBe("company_not_accessible");

    // Configure distinct plans for Altamira and Paso Real.
    await request(app)
      .put(`/internal/admin/companies/${altamiraId}/billing`)
      .set(admin)
      .send({
        monthlyFeeCents: 35_000,
        billingDay: 5,
        billingStartMonth: "2026-12",
        status: "active",
      })
      .expect(200);

    await request(app)
      .put(`/internal/admin/companies/${pasoRealId}/billing`)
      .set(admin)
      .send({
        monthlyFeeCents: 60_000,
        billingDay: 15,
        billingStartMonth: "2026-12",
        status: "active",
      })
      .expect(200);

    // Regular operator sees only their own company.
    const vickyRes = await request(app)
      .get("/internal/billing")
      .set(altamiraOp)
      .expect(200);
    expect(vickyRes.body.company).toEqual({
      id: altamiraId,
      name: "Altamira Uruguay",
    });
    expect(vickyRes.body.plan.monthlyFeeCents).toBe(35_000);
    expect(JSON.stringify(vickyRes.body)).not.toContain("Paso Real");

    // Multi-company operator defaults to oldest active membership (Altamira) and switches via X-Company-Id.
    const multiDefault = await request(app)
      .get("/internal/billing")
      .set(multiOp)
      .expect(200);
    expect(multiDefault.body.company.id).toBe(altamiraId);
    expect(multiDefault.body.plan.monthlyFeeCents).toBe(35_000);

    const multiSwitched = await request(app)
      .get("/internal/billing")
      .set({ ...multiOp, "X-Company-Id": pasoRealId })
      .expect(200);
    expect(multiSwitched.body.company).toEqual({
      id: pasoRealId,
      name: "Paso Real Logistics",
    });
    expect(multiSwitched.body.plan.monthlyFeeCents).toBe(60_000);

    // Platform admin accesses any active company's client billing via support access (X-Company-Id).
    const adminSupport = await request(app)
      .get("/internal/billing")
      .set({ ...admin, "X-Company-Id": pasoRealId })
      .expect(200);
    expect(adminSupport.body.company).toEqual({
      id: pasoRealId,
      name: "Paso Real Logistics",
    });
    expect(adminSupport.body.plan.monthlyFeeCents).toBe(60_000);
  });
});

describe("unconfigured company and payment info visibility", () => {
  it("returns unconfigured plan, zeroed summary, empty lists, and null paymentInfo until settings have contact or payment text", async () => {
    const initial = await request(app)
      .get("/internal/billing")
      .set(altamiraOp)
      .expect(200);

    expect(initial.body).toEqual({
      company: { id: altamiraId, name: "Altamira Uruguay" },
      plan: {
        configured: false,
        monthlyFeeCents: 0,
        billingDay: 1,
        billingStartMonth: null,
        status: "active",
        anthropicPaidByPlatform: false,
      },
      summary: {
        currentMonth: "2026-12",
        pendingCents: 0,
        overdueCents: 0,
        overdueCount: 0,
        pendingCount: 0,
        paidCents: 0,
        paidCount: 0,
        issuedInvoicesCount: 0,
        nextDueDate: null,
      },
      paymentInfo: null,
      charges: [],
      invoices: [],
    });

    // Settings row with whitespace-only paymentDetails, issuerEmail, and issuerPhone still yields paymentInfo: null.
    await db.platformBillingSettings.create({
      data: {
        id: "default",
        issuerName: "LeadScope",
        issuerEmail: "   ",
        issuerPhone: "",
        paymentDetails: "   ",
        issuerAddress: "Montevideo",
        footerNotes: "Pie de factura",
      },
    });

    const blankSettings = await request(app)
      .get("/internal/billing")
      .set(altamiraOp)
      .expect(200);
    expect(blankSettings.body.paymentInfo).toBeNull();

    // Populating paymentDetails (or issuer contact) surfaces paymentInfo without unrelated settings fields.
    await request(app)
      .put("/internal/admin/billing/settings")
      .set(admin)
      .send({
        issuerName: "LeadScope Software",
        issuerEmail: "cobros@leadscope.io",
        issuerPhone: "+598 99 123 456",
        issuerAddress: "Av. Rivera 2100, Montevideo",
        paymentDetails: "Banco Itaú USD — Cuenta 1234567",
        footerNotes: "Documento comercial no fiscal.",
        invoicePrefix: "FAC",
      })
      .expect(200);

    const withPaymentInfo = await request(app)
      .get("/internal/billing")
      .set(altamiraOp)
      .expect(200);
    expect(withPaymentInfo.body.paymentInfo).toEqual({
      issuerName: "LeadScope Software",
      issuerEmail: "cobros@leadscope.io",
      issuerPhone: "+598 99 123 456",
      paymentDetails: "Banco Itaú USD — Cuenta 1234567",
    });
    expect("issuerAddress" in withPaymentInfo.body.paymentInfo).toBe(false);
    expect("footerNotes" in withPaymentInfo.body.paymentInfo).toBe(false);
    expect("invoicePrefix" in withPaymentInfo.body.paymentInfo).toBe(false);

    // Having only issuerEmail (no paymentDetails) still returns paymentInfo.
    await request(app)
      .put("/internal/admin/billing/settings")
      .set(admin)
      .send({
        issuerName: "LeadScope Software",
        issuerEmail: "cobros@leadscope.io",
        issuerPhone: null,
        paymentDetails: null,
        invoicePrefix: "FAC",
      })
      .expect(200);

    const emailOnly = await request(app)
      .get("/internal/billing")
      .set(altamiraOp)
      .expect(200);
    expect(emailOnly.body.paymentInfo).toEqual({
      issuerName: "LeadScope Software",
      issuerEmail: "cobros@leadscope.io",
      issuerPhone: null,
      paymentDetails: null,
    });
  });
});

describe("configured company charges, summary math, and strict privacy boundary", () => {
  it("computes real + synthesized charges and summary accurately while stripping all internal notes and voided invoice data", async () => {
    // Configure Altamira with confidential internal profile notes starting Nov 2026.
    await request(app)
      .put(`/internal/admin/companies/${altamiraId}/billing`)
      .set(admin)
      .send({
        monthlyFeeCents: 35_000,
        billingDay: 5,
        billingStartMonth: "2026-11",
        status: "active",
        anthropicPaidByPlatform: true,
        notes: "CONFIDENTIAL_PROFILE_NOTE_DO_NOT_LEAK",
      })
      .expect(200);

    // Configure Paso Real too to ensure zero cross-tenant leakage.
    await request(app)
      .put(`/internal/admin/companies/${pasoRealId}/billing`)
      .set(admin)
      .send({
        monthlyFeeCents: 99_000,
        billingDay: 10,
        billingStartMonth: "2026-12",
        status: "active",
        notes: "PASO_REAL_SECRET_NOTE",
      })
      .expect(200);

    await request(app)
      .put("/internal/admin/billing/settings")
      .set(admin)
      .send({
        issuerName: "LeadScope Studio",
        issuerEmail: "billing@leadscope.io",
        paymentDetails: "BROU USD 001555-00001",
        invoicePrefix: "FAC",
      })
      .expect(200);

    // 1. Persisted paid Nov 2026 subscription charge (with confidential admin note).
    const novPaidRes = await request(app)
      .post(`/internal/admin/billing/companies/${altamiraId}/mark-paid`)
      .set(admin)
      .send({
        month: "2026-11",
        kind: "subscription",
        paymentMethod: "Transferencia BROU",
        notes: "CONFIDENTIAL_PAID_CHARGE_NOTE",
      })
      .expect(200);
    const novPaidChargeId = novPaidRes.body.charge.id as string;

    // 2. Dec 2026 LLM usage: 1M input + 2M output on claude-haiku-4-5 = $11.00 = 1_100 cents.
    // Leaves Dec 2026 subscription (overdue: due Dec 5 < NOW Dec 17) and Dec 2026 Anthropic
    // reimbursement (pending: due Dec 31 > NOW Dec 17) both synthesized!
    await db.llmUsage.create({
      data: {
        companyId: altamiraId,
        model: "claude-haiku-4-5",
        inputTokens: 1_000_000,
        outputTokens: 2_000_000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        latencyMs: 45,
        createdAt: new Date("2026-12-10T15:00:00.000Z"),
      },
    });

    // 3. Persisted pending one-time charge due Dec 20 (not overdue) with confidential admin note.
    const oneTimeRes = await request(app)
      .post("/internal/admin/billing/charges")
      .set(admin)
      .send({
        companyId: altamiraId,
        month: "2026-12",
        kind: "one_time",
        description: "Integración formulario web",
        amountCents: 15_000,
        status: "pending",
        dueDate: "2026-12-20",
        notes: "CONFIDENTIAL_ONE_TIME_NOTE",
      })
      .expect(201);
    const oneTimeChargeId = oneTimeRes.body.charge.id as string;

    // 4. Persisted waived charge (must not count toward pending, overdue, or paid totals).
    await request(app)
      .post("/internal/admin/billing/charges")
      .set(admin)
      .send({
        companyId: altamiraId,
        month: "2026-12",
        kind: "one_time",
        description: "Bonificación por demora",
        amountCents: 5_000,
        status: "waived",
        notes: "CONFIDENTIAL_WAIVED_NOTE",
      })
      .expect(201);

    // 5. Issue invoice #1 for Nov paid subscription (stays issued).
    const issuedInvRes = await request(app)
      .post("/internal/admin/billing/invoices")
      .set(admin)
      .send({
        companyId: altamiraId,
        charges: [{ type: "persisted", chargeId: novPaidChargeId }],
        notes: "Gracias por su pago de noviembre.",
      })
      .expect(201);
    const issuedInv = issuedInvRes.body.invoice;

    // 6. Issue invoice #2 for the one-time charge, then VOID it with a confidential reason.
    const toVoidRes = await request(app)
      .post("/internal/admin/billing/invoices")
      .set(admin)
      .send({
        companyId: altamiraId,
        charges: [{ type: "persisted", chargeId: oneTimeChargeId }],
      })
      .expect(201);
    const voidedInvId = toVoidRes.body.invoice.id as string;

    await request(app)
      .post(`/internal/admin/billing/invoices/${voidedInvId}/void`)
      .set(admin)
      .send({ reason: "CONFIDENTIAL_VOID_REASON_DO_NOT_LEAK" })
      .expect(200);

    // Also create a second persisted charge forcibly linked to a voided invoice at the DB level
    // to prove the DTO mapper itself blocks voided invoices from appearing on charge.invoice.
    const orphanedVoidedCharge = await db.clientCharge.create({
      data: {
        companyId: altamiraId,
        month: "2026-11",
        kind: "one_time",
        description: "Cargo bonificado con factura anulada",
        amountCents: 2_000,
        status: "waived",
        notes: "CONFIDENTIAL_ORPHAN_NOTE",
        invoiceId: voidedInvId,
      },
    });

    const res = await request(app)
      .get("/internal/billing")
      .set(altamiraOp)
      .expect(200);

    // Compare against admin company detail: same synthesized + real charges (6 total).
    const adminDetail = await request(app)
      .get(`/internal/admin/companies/${altamiraId}`)
      .set(admin)
      .expect(200);
    expect(res.body.charges).toHaveLength(adminDetail.body.charges.length);
    expect(res.body.charges).toHaveLength(6);

    // Plan matches without internal notes.
    expect(res.body.plan).toEqual({
      configured: true,
      monthlyFeeCents: 35_000,
      billingDay: 5,
      billingStartMonth: "2026-11",
      status: "active",
      anthropicPaidByPlatform: true,
    });
    expect("notes" in res.body.plan).toBe(false);
    expect("updatedAt" in res.body.plan).toBe(false);

    // Exact summary totals:
    // - Paid: Nov subscription (35_000) -> paidCents = 35_000, paidCount = 1
    // - Pending: Dec subscription (35_000, overdue, due Dec 5) + Dec Anthropic (1_100, pending, due Dec 31)
    //            + Dec one-time (15_000, pending, due Dec 20) -> pendingCents = 51_100, pendingCount = 3
    // - Overdue: Dec subscription (35_000) -> overdueCents = 35_000, overdueCount = 1
    // - Waived: Dec waived (5_000) + Nov waived (2_000) -> excluded from all totals
    // - Issued invoices: 1 (voided invoice excluded)
    // - nextDueDate: earliest pending dueDate = 2026-12-05 00:00 America/Montevideo = 2026-12-05T03:00:00.000Z
    expect(res.body.summary).toEqual({
      currentMonth: "2026-12",
      pendingCents: 51_100,
      overdueCents: 35_000,
      overdueCount: 1,
      pendingCount: 3,
      paidCents: 35_000,
      paidCount: 1,
      issuedInvoicesCount: 1,
      nextDueDate: "2026-12-05T03:00:00.000Z",
    });

    // Verify specific charges and strict DTO shape (no `notes`, no `expected`, no voided invoice).
    for (const charge of res.body.charges as Array<Record<string, unknown>>) {
      expect("notes" in charge).toBe(false);
      expect("expected" in charge).toBe(false);
      expect("companyId" in charge).toBe(false);
    }

    const decSub = res.body.charges.find(
      (c: { month: string; kind: string }) =>
        c.month === "2026-12" && c.kind === "subscription",
    );
    expect(decSub).toEqual({
      id: null,
      synthetic: true,
      month: "2026-12",
      kind: "subscription",
      description: "Abono mensual",
      amountCents: 35_000,
      status: "pending",
      overdue: true,
      effectiveStatus: "overdue",
      dueDate: "2026-12-05T03:00:00.000Z",
      paidAt: null,
      paymentMethod: null,
      invoice: null,
    });

    const decAnthropic = res.body.charges.find(
      (c: { month: string; kind: string }) =>
        c.month === "2026-12" && c.kind === "anthropic_reimbursement",
    );
    expect(decAnthropic).toMatchObject({
      id: null,
      synthetic: true,
      month: "2026-12",
      kind: "anthropic_reimbursement",
      amountCents: 1_100,
      status: "pending",
      overdue: false,
      effectiveStatus: "pending",
      dueDate: "2026-12-31T03:00:00.000Z",
      invoice: null,
    });

    const novPaid = res.body.charges.find(
      (c: { id: string | null }) => c.id === novPaidChargeId,
    );
    expect(novPaid).toMatchObject({
      id: novPaidChargeId,
      synthetic: false,
      status: "paid",
      effectiveStatus: "paid",
      paymentMethod: "Transferencia BROU",
      invoice: { id: issuedInv.id, number: issuedInv.number },
    });
    expect("status" in novPaid.invoice).toBe(false);

    const oneTime = res.body.charges.find(
      (c: { id: string | null }) => c.id === oneTimeChargeId,
    );
    expect(oneTime.invoice).toBeNull();

    const orphan = res.body.charges.find(
      (c: { id: string | null }) => c.id === orphanedVoidedCharge.id,
    );
    expect(orphan.invoice).toBeNull();

    // Only the issued invoice appears, stripped of internal admin fields.
    expect(res.body.invoices).toHaveLength(1);
    const [clientInv] = res.body.invoices;
    expect(clientInv).toMatchObject({
      id: issuedInv.id,
      number: issuedInv.number,
      recipientName: "Altamira Uruguay",
      notes: "Gracias por su pago de noviembre.",
      totalCents: 35_000,
    });
    expect("createdByEmail" in clientInv).toBe(false);
    expect("voidedAt" in clientInv).toBe(false);
    expect("voidReason" in clientInv).toBe(false);
    expect("status" in clientInv).toBe(false);
    expect(clientInv.items).toHaveLength(1);
    expect(Object.keys(clientInv.items[0]).sort()).toEqual([
      "amountCents",
      "description",
      "id",
      "periodMonth",
    ]);

    // Serialized payload never contains any confidential admin note, void reason, admin email, or other company data.
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain("CONFIDENTIAL_PROFILE_NOTE");
    expect(serialized).not.toContain("CONFIDENTIAL_PAID_CHARGE_NOTE");
    expect(serialized).not.toContain("CONFIDENTIAL_ONE_TIME_NOTE");
    expect(serialized).not.toContain("CONFIDENTIAL_WAIVED_NOTE");
    expect(serialized).not.toContain("CONFIDENTIAL_ORPHAN_NOTE");
    expect(serialized).not.toContain("CONFIDENTIAL_VOID_REASON");
    expect(serialized).not.toContain("admin@example.com");
    expect(serialized).not.toContain("PASO_REAL_SECRET_NOTE");
    expect(serialized).not.toContain(voidedInvId);

    // Paying the overdue Dec subscription moves nextDueDate forward to Dec 20 (the one-time charge).
    await request(app)
      .post(`/internal/admin/billing/companies/${altamiraId}/mark-paid`)
      .set(admin)
      .send({ month: "2026-12", kind: "subscription" })
      .expect(200);

    const afterPay = await request(app)
      .get("/internal/billing")
      .set(altamiraOp)
      .expect(200);
    expect(afterPay.body.summary).toMatchObject({
      overdueCount: 0,
      overdueCents: 0,
      pendingCount: 2,
      pendingCents: 16_100,
      paidCount: 2,
      paidCents: 70_000,
      nextDueDate: "2026-12-20T03:00:00.000Z",
    });
  });
});

describe("client invoice PDF endpoint", () => {
  it("streams issued invoice PDFs inline or as attachment and rejects cross-tenant, voided, and missing invoices with 404", async () => {
    await request(app)
      .put("/internal/admin/billing/settings")
      .set(admin)
      .send({
        issuerName: "LeadScope Studio",
        issuerEmail: "billing@leadscope.io",
        paymentDetails: "Transferencia bancaria USD — Cuenta 987654321",
        invoicePrefix: "FAC",
      })
      .expect(200);

    const altCharge = (
      await request(app)
        .post("/internal/admin/billing/charges")
        .set(admin)
        .send({
          companyId: altamiraId,
          month: "2026-12",
          kind: "one_time",
          description: "Implementación inicial Altamira",
          amountCents: 25_000,
          status: "pending",
        })
        .expect(201)
    ).body.charge;

    const altIssuedInvoice = (
      await request(app)
        .post("/internal/admin/billing/invoices")
        .set(admin)
        .send({
          companyId: altamiraId,
          charges: [{ type: "persisted", chargeId: altCharge.id }],
        })
        .expect(201)
    ).body.invoice;

    const altVoidCharge = (
      await request(app)
        .post("/internal/admin/billing/charges")
        .set(admin)
        .send({
          companyId: altamiraId,
          month: "2026-12",
          kind: "one_time",
          description: "Cargo luego anulado",
          amountCents: 10_000,
          status: "pending",
        })
        .expect(201)
    ).body.charge;

    const altVoidedInvoice = (
      await request(app)
        .post("/internal/admin/billing/invoices")
        .set(admin)
        .send({
          companyId: altamiraId,
          charges: [{ type: "persisted", chargeId: altVoidCharge.id }],
        })
        .expect(201)
    ).body.invoice;

    await request(app)
      .post(`/internal/admin/billing/invoices/${altVoidedInvoice.id}/void`)
      .set(admin)
      .send({ reason: "Emitida por error" })
      .expect(200);

    const pasoCharge = (
      await request(app)
        .post("/internal/admin/billing/charges")
        .set(admin)
        .send({
          companyId: pasoRealId,
          month: "2026-12",
          kind: "one_time",
          description: "Implementación Paso Real",
          amountCents: 40_000,
          status: "pending",
        })
        .expect(201)
    ).body.charge;

    const pasoInvoice = (
      await request(app)
        .post("/internal/admin/billing/invoices")
        .set(admin)
        .send({
          companyId: pasoRealId,
          charges: [{ type: "persisted", chargeId: pasoCharge.id }],
        })
        .expect(201)
    ).body.invoice;

    // 1. Default inline PDF download for own issued invoice.
    const inlineRes = await request(app)
      .get(`/internal/billing/invoices/${altIssuedInvoice.id}/pdf`)
      .set(altamiraOp)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);

    expect(inlineRes.headers["content-type"]).toContain("application/pdf");
    expect(inlineRes.headers["cache-control"]).toBe("private, no-store");
    expect(inlineRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(inlineRes.headers["content-disposition"]).toMatch(
      new RegExp(`^inline; filename="${altIssuedInvoice.number}\\.pdf"`),
    );

    const pdfBuf = inlineRes.body as Buffer;
    expect(pdfBuf.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    const pdfText = await readPdfText(pdfBuf);
    expect(pdfText).toContain("LeadScope Studio");
    expect(pdfText).toContain(altIssuedInvoice.number);
    expect(pdfText).toContain("Altamira Uruguay");
    expect(pdfText).toContain("Implementación inicial Altamira");
    expect(pdfText).toContain("USD 250.00");
    expect(pdfText).toContain("Transferencia bancaria USD — Cuenta 987654321");

    // 2. Attachment disposition with ?download=1.
    const attachmentRes = await request(app)
      .get(`/internal/billing/invoices/${altIssuedInvoice.id}/pdf?download=1`)
      .set(altamiraOp)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);

    expect(attachmentRes.headers["content-disposition"]).toMatch(
      new RegExp(`^attachment; filename="${altIssuedInvoice.number}\\.pdf"`),
    );
    expect(attachmentRes.headers["cache-control"]).toBe("private, no-store");

    // 3. Platform admin via support access can also fetch the company's issued PDF.
    const adminPdfRes = await request(app)
      .get(`/internal/billing/invoices/${pasoInvoice.id}/pdf`)
      .set({ ...admin, "X-Company-Id": pasoRealId })
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    expect((adminPdfRes.body as Buffer).subarray(0, 5).toString("ascii")).toBe(
      "%PDF-",
    );

    // 4. Another company's issued invoice returns 404.
    await request(app)
      .get(`/internal/billing/invoices/${pasoInvoice.id}/pdf`)
      .set(altamiraOp)
      .expect(404);

    // 5. Same company's voided invoice returns 404.
    await request(app)
      .get(`/internal/billing/invoices/${altVoidedInvoice.id}/pdf`)
      .set(altamiraOp)
      .expect(404);

    // 6. Nonexistent invoice id returns 404.
    await request(app)
      .get("/internal/billing/invoices/inv_does_not_exist/pdf")
      .set(altamiraOp)
      .expect(404);
  });

  it("blocks archived operators and archived companies with 403 across billing and PDF endpoints", async () => {
    const charge = (
      await request(app)
        .post("/internal/admin/billing/charges")
        .set(admin)
        .send({
          companyId: altamiraId,
          month: "2026-12",
          kind: "one_time",
          description: "Cargo test",
          amountCents: 10_000,
          status: "pending",
        })
        .expect(201)
    ).body.charge;

    const invoice = (
      await request(app)
        .post("/internal/admin/billing/invoices")
        .set(admin)
        .send({
          companyId: altamiraId,
          charges: [{ type: "persisted", chargeId: charge.id }],
        })
        .expect(201)
    ).body.invoice;

    await db.operator.updateMany({
      where: { companyId: altamiraId, email: "vicky@altamira.uy" },
      data: { archivedAt: NOW },
    });

    const archivedOpRes = await request(app)
      .get("/internal/billing")
      .set(altamiraOp)
      .expect(403);
    expect(archivedOpRes.body.error.code).toBe("operator_archived");

    const archivedOpPdf = await request(app)
      .get(`/internal/billing/invoices/${invoice.id}/pdf`)
      .set(altamiraOp)
      .expect(403);
    expect(archivedOpPdf.body.error.code).toBe("operator_archived");

    await db.operator.updateMany({
      where: { companyId: altamiraId, email: "vicky@altamira.uy" },
      data: { archivedAt: null },
    });
    await db.company.update({
      where: { id: altamiraId },
      data: { archivedAt: NOW },
    });

    const archivedCoRes = await request(app)
      .get("/internal/billing")
      .set(altamiraOp)
      .expect(403);
    expect(archivedCoRes.body.error.code).toBe("company_archived");

    const archivedCoPdf = await request(app)
      .get(`/internal/billing/invoices/${invoice.id}/pdf`)
      .set(altamiraOp)
      .expect(403);
    expect(archivedCoPdf.body.error.code).toBe("company_archived");
  });

  it("handles non-active billing statuses and zero-fee Anthropic-rebilled plans without synthesizing invalid charges", async () => {
    await db.llmUsage.create({
      data: {
        companyId: altamiraId,
        model: "claude-haiku-4-5",
        inputTokens: 1_000_000,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        latencyMs: 40,
        createdAt: new Date("2026-12-10T15:00:00.000Z"),
      },
    });

    // Paused profile must not synthesize subscription or Anthropic reimbursement charges.
    await request(app)
      .put(`/internal/admin/companies/${altamiraId}/billing`)
      .set(admin)
      .send({
        monthlyFeeCents: 35_000,
        billingDay: 5,
        billingStartMonth: "2026-12",
        status: "paused",
        anthropicPaidByPlatform: true,
      })
      .expect(200);

    const pausedRes = await request(app)
      .get("/internal/billing")
      .set(altamiraOp)
      .expect(200);
    expect(pausedRes.body.plan.status).toBe("paused");
    expect(pausedRes.body.charges).toEqual([]);

    // Active profile with monthlyFeeCents = 0 and anthropicPaidByPlatform = true synthesizes only Anthropic reimbursement.
    await request(app)
      .put(`/internal/admin/companies/${altamiraId}/billing`)
      .set(admin)
      .send({
        monthlyFeeCents: 0,
        billingDay: 5,
        billingStartMonth: "2026-12",
        status: "active",
        anthropicPaidByPlatform: true,
      })
      .expect(200);

    const zeroFeeRes = await request(app)
      .get("/internal/billing")
      .set(altamiraOp)
      .expect(200);
    expect(zeroFeeRes.body.charges).toHaveLength(1);
    expect(zeroFeeRes.body.charges[0]).toMatchObject({
      synthetic: true,
      kind: "anthropic_reimbursement",
      amountCents: 100,
    });
  });
});
