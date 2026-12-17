import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { optionalMonthQuerySchema } from "./admin-params.js";
import { getAdminCosts } from "./get-costs.service.js";

export function getCostsController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { month } = parseInput(optionalMonthQuerySchema, req.query);
    res.json(await getAdminCosts(ctx, month));
  };
}
