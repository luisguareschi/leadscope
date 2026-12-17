import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { optionalMonthQuerySchema } from "./admin-params.js";
import { getAdminBilling } from "./get-billing.service.js";

export function getBillingController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { month } = parseInput(optionalMonthQuerySchema, req.query);
    res.json(await getAdminBilling(ctx, month));
  };
}
