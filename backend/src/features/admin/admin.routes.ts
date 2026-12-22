import { Router } from "express";
import type { AppContext } from "../../context.js";
import {
  auditChargeWrites,
  auditCompanyWrites,
  auditInvoiceWrites,
  auditPlatformWrites,
} from "../../http/admin-audit.js";
import { createChargeController } from "./create-charge.controller.js";
import { createCostController } from "./create-cost.controller.js";
import { createInvoiceController } from "./create-invoice.controller.js";
import { deleteChargeController } from "./delete-charge.controller.js";
import { deleteCostController } from "./delete-cost.controller.js";
import { getBillingController } from "./get-billing.controller.js";
import { getBillingSettingsController } from "./get-billing-settings.controller.js";
import { getCompanyDetailController } from "./get-company-detail.controller.js";
import { getAdminCompanyMetricsController } from "./get-company-metrics.controller.js";
import { getCostsController } from "./get-costs.controller.js";
import { getInvoiceController } from "./get-invoice.controller.js";
import { getInvoicePdfController } from "./get-invoice-pdf.controller.js";
import { getOverviewController } from "./get-overview.controller.js";
import { listAuditController } from "./list-audit.controller.js";
import { listInvoicesController } from "./list-invoices.controller.js";
import { listUsersController } from "./list-users.controller.js";
import { markCompanyPaidController } from "./mark-company-paid.controller.js";
import { updateBillingSettingsController } from "./update-billing-settings.controller.js";
import { updateChargeController } from "./update-charge.controller.js";
import { updateCompanyBillingController } from "./update-company-billing.controller.js";
import { updateCostController } from "./update-cost.controller.js";
import { updateKapsoPlanController } from "./update-kapso-plan.controller.js";
import { voidInvoiceController } from "./void-invoice.controller.js";

export function adminRoutes(ctx: AppContext): Router {
  const router = Router();
  const auditCompany = auditCompanyWrites(ctx);
  const auditCharge = auditChargeWrites(ctx);
  const auditInvoice = auditInvoiceWrites(ctx);
  const auditPlatform = auditPlatformWrites(ctx);

  router.get("/overview", getOverviewController(ctx));

  router.get("/companies/:companyId", getCompanyDetailController(ctx));
  router.get(
    "/companies/:companyId/metrics",
    getAdminCompanyMetricsController(ctx),
  );
  router.put(
    "/companies/:companyId/kapso-plan",
    auditCompany,
    updateKapsoPlanController(ctx),
  );
  router.put(
    "/companies/:companyId/billing",
    auditCompany,
    updateCompanyBillingController(ctx),
  );

  router.get("/users", listUsersController(ctx));

  router.get("/billing", getBillingController(ctx));
  router.get("/billing/settings", getBillingSettingsController(ctx));
  router.put(
    "/billing/settings",
    auditPlatform,
    updateBillingSettingsController(ctx),
  );
  router.get("/billing/invoices", listInvoicesController(ctx));
  router.post("/billing/invoices", auditInvoice, createInvoiceController(ctx));
  router.get("/billing/invoices/:invoiceId", getInvoiceController(ctx));
  router.post(
    "/billing/invoices/:invoiceId/void",
    auditInvoice,
    voidInvoiceController(ctx),
  );
  router.get("/billing/invoices/:invoiceId/pdf", getInvoicePdfController(ctx));

  router.post("/billing/charges", auditCharge, createChargeController(ctx));
  router.patch(
    "/billing/charges/:chargeId",
    auditCharge,
    updateChargeController(ctx),
  );
  router.delete(
    "/billing/charges/:chargeId",
    auditCharge,
    deleteChargeController(ctx),
  );
  router.post(
    "/billing/companies/:companyId/mark-paid",
    auditCompany,
    markCompanyPaidController(ctx),
  );

  router.get("/costs", getCostsController(ctx));
  router.post("/costs", auditPlatform, createCostController(ctx));
  router.patch("/costs/:costId", auditPlatform, updateCostController(ctx));
  router.delete("/costs/:costId", auditPlatform, deleteCostController(ctx));

  router.get("/audit", listAuditController(ctx));

  return router;
}
