import { Router } from "express";
import type { AppContext } from "../../context.js";
import {
  deletePushSubscriptionController,
  getPushStatusController,
  sendTestPushController,
  updatePushPreferencesController,
  upsertPushSubscriptionController,
} from "./push.controller.js";

export function pushRoutes(ctx: AppContext): Router {
  const router = Router();
  router.get("/status", getPushStatusController(ctx));
  router.post("/subscriptions", upsertPushSubscriptionController(ctx));
  router.delete("/subscriptions", deletePushSubscriptionController(ctx));
  router.patch("/preferences", updatePushPreferencesController(ctx));
  router.post("/test", sendTestPushController(ctx));
  return router;
}
