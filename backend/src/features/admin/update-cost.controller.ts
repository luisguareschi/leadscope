import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { costIdParamsSchema, updateCostBodySchema } from "./admin-params.js";
import { updatePlatformCost } from "./update-cost.service.js";

export function updateCostController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { costId } = parseInput(costIdParamsSchema, req.params);
    const body = parseInput(updateCostBodySchema, req.body);
    res.json({ cost: await updatePlatformCost(ctx, costId, body) });
  };
}
