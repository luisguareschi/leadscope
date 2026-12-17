import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { costIdParamsSchema } from "./admin-params.js";
import { deletePlatformCost } from "./delete-cost.service.js";

export function deleteCostController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { costId } = parseInput(costIdParamsSchema, req.params);
    await deletePlatformCost(ctx, costId);
    res.status(204).end();
  };
}
