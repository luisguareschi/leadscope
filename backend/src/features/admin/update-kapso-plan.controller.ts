import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { sessionOf } from "../../http/require-session.js";
import { parseInput } from "../../http/validate.js";
import {
  companyIdParamsSchema,
  updateKapsoPlanBodySchema,
} from "./admin-params.js";
import { updateCompanyKapsoPlan } from "./update-kapso-plan.service.js";

export function updateKapsoPlanController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const { companyId } = parseInput(companyIdParamsSchema, req.params);
    const { kapsoPlan } = parseInput(updateKapsoPlanBodySchema, req.body);
    const actorEmail = sessionOf(req).sessionEmail;
    res.json({
      kapsoPlan: await updateCompanyKapsoPlan(
        ctx,
        companyId,
        kapsoPlan,
        actorEmail,
      ),
    });
  };
}
