import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { createCostBodySchema } from "./admin-params.js";
import { createPlatformCost } from "./create-cost.service.js";

export function createCostController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const body = parseInput(createCostBodySchema, req.body);
    res.status(201).json({ cost: await createPlatformCost(ctx, body) });
  };
}
