import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { companyIdParamsSchema } from "./admin-params.js";
import { getAdminCompanyDetail } from "./get-company-detail.service.js";

export function getCompanyDetailController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { companyId } = parseInput(companyIdParamsSchema, req.params);
    res.json(await getAdminCompanyDetail(ctx, companyId));
  };
}
