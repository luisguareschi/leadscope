import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { companyAccessOf } from "../../http/company-access.js";
import { listWhatsappTemplates } from "./list-whatsapp-templates.service.js";

export function listWhatsappTemplatesController(
  ctx: AppContext,
): RequestHandler {
  return async (req, res) => {
    const { companyId } = companyAccessOf(req);
    res.json({ templates: await listWhatsappTemplates(ctx, companyId) });
  };
}
