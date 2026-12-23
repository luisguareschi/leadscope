import { Router } from "express";
import type { AppContext } from "../../context.js";
import { getBillingController } from "./get-billing.controller.js";
import { getInvoicePdfController } from "./get-invoice-pdf.controller.js";

export function billingRoutes(ctx: AppContext): Router {
  const router = Router();
  router.get("/", getBillingController(ctx));
  router.get("/invoices/:invoiceId/pdf", getInvoicePdfController(ctx));
  return router;
}
