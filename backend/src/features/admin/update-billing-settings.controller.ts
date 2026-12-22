import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { updateBillingSettingsBodySchema } from "./admin-params.js";
import { updateAdminBillingSettings } from "./update-billing-settings.service.js";

export function updateBillingSettingsController(
  ctx: AppContext,
): RequestHandler {
  return async (req, res) => {
    const body = parseInput(updateBillingSettingsBodySchema, req.body);
    res.json({ settings: await updateAdminBillingSettings(ctx, body) });
  };
}
