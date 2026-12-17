import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { chargeIdParamsSchema } from "./admin-params.js";
import { deleteClientCharge } from "./delete-charge.service.js";

export function deleteChargeController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { chargeId } = parseInput(chargeIdParamsSchema, req.params);
    await deleteClientCharge(ctx, chargeId);
    res.status(204).end();
  };
}
