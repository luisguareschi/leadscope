import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { createChargeBodySchema } from "./admin-params.js";
import { createClientCharge } from "./create-charge.service.js";

export function createChargeController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const body = parseInput(createChargeBodySchema, req.body);
    res.status(201).json({ charge: await createClientCharge(ctx, body) });
  };
}
