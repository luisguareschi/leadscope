import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { getClientBilling } from "./get-billing.service.js";

export function getBillingController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const access = companyAccessOf(req);
    const overview = await getClientBilling(ctx, access.companyId);
    res.json(overview);
  };
}
