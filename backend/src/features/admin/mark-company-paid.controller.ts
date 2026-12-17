import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import {
  companyIdParamsSchema,
  markCompanyPaidBodySchema,
} from "./admin-params.js";
import { markCompanySubscriptionPaid } from "./mark-company-paid.service.js";

export function markCompanyPaidController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { companyId } = parseInput(companyIdParamsSchema, req.params);
    const body = parseInput(markCompanyPaidBodySchema, req.body);
    res.json({
      charge: await markCompanySubscriptionPaid(ctx, companyId, body),
    });
  };
}
