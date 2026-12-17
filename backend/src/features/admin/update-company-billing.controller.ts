import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import {
  companyIdParamsSchema,
  updateCompanyBillingBodySchema,
} from "./admin-params.js";
import { updateCompanyBilling } from "./update-company-billing.service.js";

export function updateCompanyBillingController(
  ctx: AppContext,
): RequestHandler {
  return async (req, res) => {
    const { companyId } = parseInput(companyIdParamsSchema, req.params);
    const body = parseInput(updateCompanyBillingBodySchema, req.body);
    res.json({
      billingProfile: await updateCompanyBilling(ctx, companyId, body),
    });
  };
}
