import { Router } from "express";
import type { AppContext } from "../../context.js";
import { auditCompanyWrites } from "../../http/admin-audit.js";
import { createChargeController } from "./create-charge.controller.js";
import { createCostController } from "./create-cost.controller.js";
import { deleteChargeController } from "./delete-charge.controller.js";
import { deleteCostController } from "./delete-cost.controller.js";
import { getBillingController } from "./get-billing.controller.js";
import { getCompanyDetailController } from "./get-company-detail.controller.js";
import { getCostsController } from "./get-costs.controller.js";
import { getOverviewController } from "./get-overview.controller.js";
import { listAuditController } from "./list-audit.controller.js";
import { listUsersController } from "./list-users.controller.js";
import { markCompanyPaidController } from "./mark-company-paid.controller.js";
import { updateChargeController } from "./update-charge.controller.js";
import { updateCompanyBillingController } from "./update-company-billing.controller.js";
import { updateCostController } from "./update-cost.controller.js";
import { updateKapsoPlanController } from "./update-kapso-plan.controller.js";

export function adminRoutes(ctx: AppContext): Router {
  const router = Router();
  const auditCompany = auditCompanyWrites(ctx);

  router.get("/overview", getOverviewController(ctx));

  router.get("/companies/:companyId", getCompanyDetailController(ctx));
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
  router.post("/billing/charges", createChargeController(ctx));
  router.patch("/billing/charges/:chargeId", updateChargeController(ctx));
  router.delete("/billing/charges/:chargeId", deleteChargeController(ctx));
  router.post(
    "/billing/companies/:companyId/mark-paid",
    auditCompany,
    markCompanyPaidController(ctx),
  );

  router.get("/costs", getCostsController(ctx));
  router.post("/costs", createCostController(ctx));
  router.patch("/costs/:costId", updateCostController(ctx));
  router.delete("/costs/:costId", deleteCostController(ctx));

  router.get("/audit", listAuditController(ctx));

  return router;
}
