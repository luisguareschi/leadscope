import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { optionalMonthQuerySchema } from "./admin-params.js";
import { getAdminOverview } from "./get-overview.service.js";

export function getOverviewController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { month } = parseInput(optionalMonthQuerySchema, req.query);
    res.json(await getAdminOverview(ctx, month));
  };
}
