import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import {
  chargeIdParamsSchema,
  updateChargeBodySchema,
} from "./admin-params.js";
import { updateClientCharge } from "./update-charge.service.js";

export function updateChargeController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { chargeId } = parseInput(chargeIdParamsSchema, req.params);
    const body = parseInput(updateChargeBodySchema, req.body);
    res.json({ charge: await updateClientCharge(ctx, chargeId, body) });
  };
}
