import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { getAdminBillingSettings } from "./get-billing-settings.service.js";

export function getBillingSettingsController(ctx: AppContext): RequestHandler {
  return async (_req, res) => {
    res.json({ settings: await getAdminBillingSettings(ctx) });
  };
}
