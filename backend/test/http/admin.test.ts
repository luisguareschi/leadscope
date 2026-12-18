import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { parseCompanyConfig } from "../../src/companies/company-config.js";
import type { AuthAdmin } from "../../src/integrations/auth/auth-admin.js";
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

beforeEach(async () => {
  await resetDb();
  altamiraId = (
    await createCompany(db, {
      slug: "altamira",
      name: "Altamira",
      secrets: {
        anthropicApiKey: "sk-ant-secret-do-not-leak",
        kapsoApiKey: "kapso-secret-do-not-leak",
        hubspotAccessToken: "pat-secret-do-not-leak",
        formLeadSecret: "form-secret-do-not-leak",
      },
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
      companyId: pasoRealId,
      email: "vicky@altamira.uy",
      supabaseUserId: "uid-vicky",
    },
  });
  await db.operator.create({
    data: {
      companyId: pasoRealId,
      email: "archived@pasoreal.uy",
      archivedAt: NOW,
    },
  });

  ctx = createTestContext({
    env: { PLATFORM_ADMIN_EMAILS: "admin@example.com" },
    now: () => NOW,
  });
  app = createApp(ctx);
});

describe("superadmin authorization", () => {
  it("refuses non-admin operators across admin endpoints", async () => {
    const endpoints: Array<[string, string]> = [
      ["get", "/internal/admin/overview"],
      ["get", `/internal/admin/companies/${altamiraId}`],
      ["put", `/internal/admin/companies/${altamiraId}/kapso-plan`],
      ["put", `/internal/admin/companies/${altamiraId}/billing`],
      ["get", "/internal/admin/users"],
      ["get", "/internal/admin/billing"],
      ["post", "/internal/admin/billing/charges"],
      ["get", "/internal/admin/costs"],
      ["post", "/internal/admin/costs"],
      ["get", "/internal/admin/audit"],
    ];

    for (const [method, path] of endpoints) {
      const req = request(app)
        [method as "get" | "post" | "put"](path)
        .set(operator);
      const res = await req.expect(403);
      expect(res.body.error.code).toBe("forbidden");
    }
  });
});

describe("kapso plan and company detail", () => {
  it("updates Kapso plan cleanly, appends settings version, audits write, and reflects in company detail", async () => {
    const updated = await request(app)
      .put(`/internal/admin/companies/${altamiraId}/kapso-plan`)
      .set(admin)
      .send({ kapsoPlan: { tier: "pro" } })
      .expect(200);

    expect(updated.body).toEqual({ kapsoPlan: { tier: "pro" } });

    const stored = await db.company.findUniqueOrThrow({
      where: { id: altamiraId },
      include: { settingsVersions: { orderBy: { createdAt: "desc" } } },
    });
    const parsed = parseCompanyConfig(stored.config);
    expect(parsed.whatsapp.kapsoPlan).toEqual({ tier: "pro" });
    // Existing config fields remain intact.
    expect(parsed.assistantName).toBe("Sofía");
    expect(stored.settingsVersions[0]).toMatchObject({
      kind: "config",
      viaSupport: true,
      createdByEmail: "admin@example.com",
    });

    // Audit entry created for the write.
    const audit = await request(app)
      .get(`/internal/admin/audit?companyId=${altamiraId}`)
      .set(admin)
      .expect(200);
    expect(audit.body.entries).toHaveLength(1);
    expect(audit.body.entries[0]).toMatchObject({
      companyId: altamiraId,
      companySlug: "altamira",
      adminEmail: "admin@example.com",
      action: `PUT /internal/admin/companies/${altamiraId}/kapso-plan`,
    });

    const detail = await request(app)
      .get(`/internal/admin/companies/${altamiraId}`)
      .set(admin)
      .expect(200);

    expect(detail.body.company).toMatchObject({
      id: altamiraId,
      name: "Altamira",
      slug: "altamira",
      hubspotEnabled: true,
    });
    expect(detail.body.integrations).toMatchObject({
      whatsapp: true,
      anthropic: true,
      hubspot: true,
      formLead: true,
      knowledgeFiles: 0,
      lastKnowledgeUploadAt: null,
    });
    // Never leak decrypted secret values.
    const serialized = JSON.stringify(detail.body);
    expect(serialized).not.toContain("do-not-leak");

    expect(detail.body.kapsoPlan).toEqual({ tier: "pro" });
    expect(detail.body.kapsoUsage).toMatchObject({
      tier: "pro",
      label: "Pro",
      monthlyMessageLimit: 100_000,
      monthlyPriceUsd: 25,
      rangeUsd: 25,
    });
    expect(detail.body.billingProfile).toMatchObject({
      configured: false,
      monthlyFeeCents: 0,
      billingDay: 1,
      status: "active",
      anthropicPaidByPlatform: false,
    });
    expect(detail.body.recentAudit).toHaveLength(1);
  });
});

describe("billing profile, charges, mark-paid, and overview", () => {
  it("manages billing profile, synthesized expected charge, mark-paid, one-time charge, and overview P&L", async () => {
    // Configure Altamira billing: $350/mo, due day 5, Anthropic absorbed by platform.
    const billingRes = await request(app)
      .put(`/internal/admin/companies/${altamiraId}/billing`)
      .set(admin)
      .send({
        monthlyFeeCents: 35_000,
        billingDay: 5,
        billingStartMonth: "2026-12",
        status: "active",
        anthropicPaidByPlatform: true,
        notes: "Plan fundador",
      })
      .expect(200);

    expect(billingRes.body.billingProfile).toMatchObject({
      monthlyFeeCents: 35_000,
      billingDay: 5,
      billingStartMonth: "2026-12",
      status: "active",
      anthropicPaidByPlatform: true,
      notes: "Plan fundador",
    });

    // Add LLM usage for Altamira in Dec 2026: 1M input + 2M output on claude-haiku-4-5 = $11.00 = 1100 cents.
    await db.llmUsage.create({
      data: {
        companyId: altamiraId,
        model: "claude-haiku-4-5",
        inputTokens: 1_000_000,
        outputTokens: 2_000_000,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        latencyMs: 50,
        createdAt: new Date("2026-12-10T15:00:00.000Z"),
      },
    });

    // Billing for 2026-12 synthesizes expected subscription (overdue since NOW is Dec 17 > Dec 5)
    // and expected Anthropic reimbursement ($11.00, pending until end of month).
    const beforePay = await request(app)
      .get("/internal/admin/billing?month=2026-12")
      .set(admin)
      .expect(200);

    expect(beforePay.body.summary).toMatchObject({
      mrrCents: 35_000,
      billedCents: 36_100,
      collectedCents: 0,
      pendingCents: 36_100,
      overdueCents: 35_000,
      overdueCount: 1,
      paidCount: 0,
      pendingCount: 2,
    });
    expect(beforePay.body.charges).toHaveLength(2);
    expect(beforePay.body.charges[0]).toMatchObject({
      id: null,
      expected: true,
      companyId: altamiraId,
      kind: "subscription",
      amountCents: 35_000,
      status: "pending",
      overdue: true,
    });
    expect(beforePay.body.charges[1]).toMatchObject({
      id: null,
      expected: true,
      companyId: altamiraId,
      kind: "anthropic_reimbursement",
      amountCents: 1_100,
      status: "pending",
      overdue: false,
    });

    // Company detail also prepends synthesized subscription + Anthropic reimbursement.
    const detailBefore = await request(app)
      .get(`/internal/admin/companies/${altamiraId}`)
      .set(admin)
      .expect(200);
    expect(detailBefore.body.charges).toHaveLength(2);
    expect(detailBefore.body.charges[0]).toMatchObject({
      id: null,
      expected: true,
      kind: "subscription",
      month: "2026-12",
      overdue: true,
    });
    expect(detailBefore.body.charges[1]).toMatchObject({
      id: null,
      expected: true,
      kind: "anthropic_reimbursement",
      month: "2026-12",
      amountCents: 1_100,
    });

    // Company metrics surfaces billedByPlatform = true while keeping Anthropic in client spend total.
    const metricsRes = await request(app)
      .get("/internal/metrics?from=2026-12-01&to=2026-12-17")
      .set(operator)
      .expect(200);
    expect(metricsRes.body.spend.anthropic.billedByPlatform).toBe(true);
    expect(metricsRes.body.spend.totalUsd).toBe(11);

    // Mark company paid atomically creates subscription charge and sets status=paid.
    const paidRes = await request(app)
      .post(`/internal/admin/billing/companies/${altamiraId}/mark-paid`)
      .set(admin)
      .send({
        month: "2026-12",
        paymentMethod: "Transferencia BROU",
      })
      .expect(200);
    expect(paidRes.body.charge).toMatchObject({
      expected: false,
      companyId: altamiraId,
      month: "2026-12",
      kind: "subscription",
      amountCents: 35_000,
      status: "paid",
      overdue: false,
      paymentMethod: "Transferencia BROU",
    });
    expect(paidRes.body.charge.id).toBeTruthy();
    expect(paidRes.body.charge.paidAt).toBe(NOW.toISOString());

    // Duplicate subscription charge for same company + month returns 409.
    await request(app)
      .post("/internal/admin/billing/charges")
      .set(admin)
      .send({
        companyId: altamiraId,
        month: "2026-12",
        kind: "subscription",
        amountCents: 35_000,
      })
      .expect(409);

    // One-time setup charge succeeds.
    const oneTimeRes = await request(app)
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
      .expect(201);
    const oneTimeId = oneTimeRes.body.charge.id as string;
    expect(oneTimeRes.body.charge).toMatchObject({
      kind: "one_time",
      description: "Configuración inicial",
      amountCents: 15_000,
      status: "pending",
    });

    // Patch charge to paid sets paidAt; patching back to pending clears paidAt.
    const patchedPaid = await request(app)
      .patch(`/internal/admin/billing/charges/${oneTimeId}`)
      .set(admin)
      .send({ status: "paid" })
      .expect(200);
    expect(patchedPaid.body.charge.paidAt).toBe(NOW.toISOString());

    const patchedPending = await request(app)
      .patch(`/internal/admin/billing/charges/${oneTimeId}`)
      .set(admin)
      .send({ status: "pending" })
      .expect(200);
    expect(patchedPending.body.charge.paidAt).toBeNull();

    // Add a platform cost ($25/mo) to verify overview P&L.
    await request(app)
      .post("/internal/admin/costs")
      .set(admin)
      .send({
        name: "Supabase Pro",
        category: "infrastructure",
        frequency: "monthly",
        amountCents: 2_500,
        startMonth: "2026-10",
      })
      .expect(201);

    // Pause Paso Real to trigger an alert.
    await db.company.update({
      where: { id: pasoRealId },
      data: {
        assistantPaused: true,
        assistantPausedByEmail: "admin@example.com",
      },
    });

    // Mark Anthropic reimbursement paid atomically (pass-through reimbursed on top of subscription).
    const paidAnthropicRes = await request(app)
      .post(`/internal/admin/billing/companies/${altamiraId}/mark-paid`)
      .set(admin)
      .send({
        month: "2026-12",
        kind: "anthropic_reimbursement",
        paymentMethod: "Transferencia BROU",
      })
      .expect(200);
    expect(paidAnthropicRes.body.charge).toMatchObject({
      expected: false,
      companyId: altamiraId,
      month: "2026-12",
      kind: "anthropic_reimbursement",
      amountCents: 1_100,
      status: "paid",
    });

    // Overview P&L: collected ($350 + $11) - costs ($25 + $11) = $325 exact net margin.
    const overview = await request(app)
      .get("/internal/admin/overview?month=2026-12")
      .set(admin)
      .expect(200);

    expect(overview.body.month).toBe("2026-12");
    expect(overview.body.currentMonth).toBe("2026-12");
    expect(overview.body.monthlyHistory).toHaveLength(6);
    expect(overview.body.kpis).toMatchObject({
      activeCompanies: 2,
      archivedCompanies: 0,
      totalActiveOperators: 2,
      mrrCents: 35_000,
      billedCents: 51_100,
      collectedCents: 36_100,
      pendingCents: 15_000,
      fixedCostsCents: 2_500,
      absorbedAnthropicCents: 1_100,
      totalCostsCents: 3_600,
      netMarginCents: 32_500,
    });
    expect(overview.body.alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "assistant_paused",
          severity: "warning",
          companyId: pasoRealId,
        }),
      ]),
    );

    // Viewing a past month (2026-11) must NOT fire a false overdue alert for Altamira's paid 2026-12 subscription.
    const pastOverview = await request(app)
      .get("/internal/admin/overview?month=2026-11")
      .set(admin)
      .expect(200);
    expect(
      pastOverview.body.alerts.filter(
        (a: { kind: string; companyId: string }) =>
          a.kind === "overdue_charge" && a.companyId === altamiraId,
      ),
    ).toHaveLength(0);

    // Delete one-time charge returns 204.
    await request(app)
      .delete(`/internal/admin/billing/charges/${oneTimeId}`)
      .set(admin)
      .expect(204);
  });
});

describe("platform costs CRUD and effectiveFromMonth split", () => {
  it("creates, splits with effectiveFromMonth preserving history, and deletes costs", async () => {
    const created = await request(app)
      .post("/internal/admin/costs")
      .set(admin)
      .send({
        name: "Render",
        category: "infrastructure",
        frequency: "monthly",
        amountCents: 1_900,
        startMonth: "2026-09",
      })
      .expect(201);
    const costId = created.body.cost.id as string;

    // One-time cost forces endMonth === startMonth.
    const oneTime = await request(app)
      .post("/internal/admin/costs")
      .set(admin)
      .send({
        name: "Dominio extra",
        category: "domain",
        frequency: "one_time",
        amountCents: 1_200,
        startMonth: "2026-12",
      })
      .expect(201);
    expect(oneTime.body.cost.endMonth).toBe("2026-12");

    // Price change effective 2026-12 splits Render into two rows.
    const split = await request(app)
      .patch(`/internal/admin/costs/${costId}`)
      .set(admin)
      .send({
        amountCents: 3_500,
        effectiveFromMonth: "2026-12",
      })
      .expect(200);
    const newCostId = split.body.cost.id as string;
    expect(newCostId).not.toBe(costId);
    expect(split.body.cost).toMatchObject({
      name: "Render",
      amountCents: 3_500,
      startMonth: "2026-12",
      endMonth: null,
    });

    // November still sees $19; December sees $35 + $12 one-time = $47.
    const nov = await request(app)
      .get("/internal/admin/costs?month=2026-11")
      .set(admin)
      .expect(200);
    expect(nov.body.summary.fixedCostsCents).toBe(1_900);

    const dec = await request(app)
      .get("/internal/admin/costs?month=2026-12")
      .set(admin)
      .expect(200);
    expect(dec.body.summary.fixedCostsCents).toBe(4_700);
    expect(dec.body.allCosts).toHaveLength(3);

    await request(app)
      .delete(`/internal/admin/costs/${newCostId}`)
      .set(admin)
      .expect(204);
  });
});

describe("global users directory", () => {
  it("lists operators across companies, filters by status/company/search, and deduplicates auth lookups", async () => {
    const getUserById = vi.fn().mockResolvedValue({
      id: "uid-vicky",
      email: "vicky@altamira.uy",
      confirmed: true,
      lastSignInAt: "2026-12-16T10:00:00.000Z",
    });
    const customAuthAdmin: AuthAdmin = {
      ...ctx.authAdmin,
      getUserById,
    };
    const customApp = createApp(
      createTestContext({
        env: { PLATFORM_ADMIN_EMAILS: "admin@example.com" },
        now: () => NOW,
        authAdmin: customAuthAdmin,
      }),
    );

    const all = await request(customApp)
      .get("/internal/admin/users")
      .set(admin)
      .expect(200);
    expect(all.body.users).toHaveLength(3);
    // uid-vicky appears in two companies, looked up only once.
    expect(getUserById).toHaveBeenCalledTimes(1);
    expect(
      all.body.users.filter((u: { confirmed: boolean }) => u.confirmed),
    ).toHaveLength(2);

    const activeOnly = await request(customApp)
      .get("/internal/admin/users?status=active")
      .set(admin)
      .expect(200);
    expect(activeOnly.body.users).toHaveLength(2);

    const archivedOnly = await request(customApp)
      .get("/internal/admin/users?status=archived")
      .set(admin)
      .expect(200);
    expect(archivedOnly.body.users).toHaveLength(1);
    expect(archivedOnly.body.users[0].email).toBe("archived@pasoreal.uy");

    const byCompany = await request(customApp)
      .get(`/internal/admin/users?companyId=${altamiraId}`)
      .set(admin)
      .expect(200);
    expect(byCompany.body.users).toHaveLength(1);

    const bySearch = await request(customApp)
      .get("/internal/admin/users?search=paso")
      .set(admin)
      .expect(200);
    expect(bySearch.body.users).toHaveLength(2);
  });
});

describe("audit trail, rollover overdue alerts, and admin metrics company override", () => {
  it("audits billing charge and platform cost writes and rejects out-of-range months", async () => {
    await request(app)
      .get("/internal/admin/overview?month=0000-01")
      .set(admin)
      .expect(400);
    await request(app)
      .get("/internal/admin/overview?month=9999-12")
      .set(admin)
      .expect(400);

    const chargeRes = await request(app)
      .post("/internal/admin/billing/charges")
      .set(admin)
      .send({
        companyId: altamiraId,
        month: "2026-12",
        kind: "one_time",
        description: "Ajuste auditado",
        amountCents: 5_000,
        status: "pending",
      })
      .expect(201);
    const chargeId = chargeRes.body.charge.id as string;

    await request(app)
      .patch(`/internal/admin/billing/charges/${chargeId}`)
      .set(admin)
      .send({ status: "paid" })
      .expect(200);

    await request(app)
      .delete(`/internal/admin/billing/charges/${chargeId}`)
      .set(admin)
      .expect(204);

    const costRes = await request(app)
      .post("/internal/admin/costs")
      .set(admin)
      .send({
        name: "Dominio auditado",
        category: "domain",
        frequency: "one_time",
        amountCents: 1_500,
        startMonth: "2026-12",
      })
      .expect(201);
    const costId = costRes.body.cost.id as string;

    await request(app)
      .delete(`/internal/admin/costs/${costId}`)
      .set(admin)
      .expect(204);

    const audit = await request(app)
      .get("/internal/admin/audit?limit=20")
      .set(admin)
      .expect(200);
    const actions = (
      audit.body.entries as Array<{ action: string; companySlug: string }>
    ).map((e) => `${e.companySlug}:${e.action}`);
    expect(actions).toEqual(
      expect.arrayContaining([
        "altamira:POST /internal/admin/billing/charges",
        `altamira:PATCH /internal/admin/billing/charges/${chargeId}`,
        `altamira:DELETE /internal/admin/billing/charges/${chargeId}`,
        "platform:POST /internal/admin/costs",
        `platform:DELETE /internal/admin/costs/${costId}`,
      ]),
    );
  });

  it("gates synthetic Anthropic rebilling on billingStartMonth and keeps unpaid prior-month charges visible on rollover", async () => {
    // Configure Altamira with billingStartMonth 2026-12 and anthropicPaidByPlatform = true.
    await request(app)
      .put(`/internal/admin/companies/${altamiraId}/billing`)
      .set(admin)
      .send({
        monthlyFeeCents: 35_000,
        billingDay: 5,
        billingStartMonth: "2026-12",
        status: "active",
        anthropicPaidByPlatform: true,
      })
      .expect(200);

    // Seed pre-billing November LLM usage AND billable December LLM usage.
    await db.llmUsage.createMany({
      data: [
        {
          companyId: altamiraId,
          model: "claude-sonnet-4-6",
          inputTokens: 1_000_000,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          latencyMs: 500,
          createdAt: new Date("2026-11-15T12:00:00.000Z"),
        },
        {
          companyId: altamiraId,
          model: "claude-sonnet-4-6",
          inputTokens: 1_000_000,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          latencyMs: 500,
          createdAt: new Date("2026-12-15T12:00:00.000Z"),
        },
      ],
    });

    // Pre-billing November must NOT synthesize an anthropic_reimbursement charge.
    const novBilling = await request(app)
      .get("/internal/admin/billing?month=2026-11")
      .set(admin)
      .expect(200);
    expect(novBilling.body.charges).toHaveLength(0);

    // On 2027-01-02, unpaid December subscription & Anthropic reimbursement must stay visible
    // in company detail and raise an overdue_charge alert in overview.
    const janApp = createApp(
      createTestContext({
        env: { PLATFORM_ADMIN_EMAILS: "admin@example.com" },
        now: () => new Date("2027-01-02T15:00:00.000Z"),
      }),
    );

    const janDetail = await request(janApp)
      .get(`/internal/admin/companies/${altamiraId}`)
      .set(admin)
      .expect(200);
    const decSynthetic = (
      janDetail.body.charges as Array<{
        month: string;
        kind: string;
        overdue: boolean;
        synthetic: boolean;
      }>
    ).filter((c) => c.month === "2026-12" && c.synthetic);
    expect(decSynthetic).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          month: "2026-12",
          kind: "subscription",
          overdue: true,
        }),
        expect.objectContaining({
          month: "2026-12",
          kind: "anthropic_reimbursement",
          overdue: true,
        }),
      ]),
    );

    const janOverview = await request(janApp)
      .get("/internal/admin/overview?month=2027-01")
      .set(admin)
      .expect(200);
    expect(janOverview.body.alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "overdue_charge",
          companyId: altamiraId,
        }),
      ]),
    );
  });

  it("loads requested company metrics on /internal/admin/companies/:companyId/metrics even with X-Company-Id set", async () => {
    const res = await request(app)
      .get(`/internal/admin/companies/${pasoRealId}/metrics`)
      .set({ ...admin, "X-Company-Id": altamiraId })
      .expect(200);
    expect(res.body.company.id).toBe(pasoRealId);
  });

  it("does not emit integration_error for recent failed WhatsApp messages, while still alerting on HubSpot sync errors", async () => {
    const pasoThread = await db.thread.create({
      data: {
        companyId: pasoRealId,
        phone: "+59899111000",
        waId: "59899111000",
      },
    });
    await db.message.create({
      data: {
        companyId: pasoRealId,
        threadId: pasoThread.id,
        direction: "outbound",
        type: "text",
        body: "Fallido reciente",
        status: "failed",
        imported: false,
        sentAt: new Date(NOW.getTime() - 60 * 60 * 1000),
      },
    });

    await db.thread.create({
      data: {
        companyId: altamiraId,
        phone: "+59899222000",
        waId: "59899222000",
        crmPendingAction: "update",
        crmLastError: "HubSpot 503",
      },
    });

    const overview = await request(app)
      .get("/internal/admin/overview?month=2026-12")
      .set(admin)
      .expect(200);

    const integrationAlerts = (
      overview.body.alerts as Array<{
        kind: string;
        companyId: string;
        message: string;
      }>
    ).filter((a) => a.kind === "integration_error");

    expect(integrationAlerts).toEqual([
      expect.objectContaining({
        kind: "integration_error",
        severity: "error",
        companyId: altamiraId,
        message: "1 error de sincronización con HubSpot.",
      }),
    ]);
  });

  it("does not emit a stale knowledge alert when files are older than 30 days", async () => {
    const staleDate = new Date(NOW.getTime() - 45 * 86_400_000);
    await db.knowledgeFile.create({
      data: {
        companyId: altamiraId,
        name: "Tarifario.pdf",
        nameKey: "tarifario.pdf",
        format: "pdf",
        mimeType: "application/pdf",
        sizeBytes: 120,
        sha256: "stale-sha256",
        text: "Contenido de prueba",
        charCount: 19,
        createdAt: staleDate,
        updatedAt: staleDate,
      },
    });

    const overview = await request(app)
      .get("/internal/admin/overview?month=2026-12")
      .set(admin)
      .expect(200);

    const alerts = overview.body.alerts as Array<{ kind: string }>;
    expect(alerts.some((a) => a.kind === "stale_knowledge")).toBe(false);
    const altamiraRow = (
      overview.body.companies as Array<{
        id: string;
        integrations: { knowledgeFiles: number };
      }>
    ).find((c) => c.id === altamiraId);
    expect(altamiraRow?.integrations.knowledgeFiles).toBe(1);
  });
});
