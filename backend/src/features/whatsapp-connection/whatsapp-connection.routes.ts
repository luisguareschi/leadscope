import { Router } from "express";
import type { AppContext } from "../../context.js";
import { checkWhatsappConnectionController } from "./check-whatsapp-connection.controller.js";
import { syncWhatsappHistoryController } from "./sync-whatsapp-history.controller.js";

export function whatsappConnectionRoutes(ctx: AppContext): Router {
  const router = Router();
  router.get("/connection-check", checkWhatsappConnectionController(ctx));
  router.post("/sync-history", syncWhatsappHistoryController(ctx));
  return router;
}
