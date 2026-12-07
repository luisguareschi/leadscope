import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { resolveCompanyAccess } from "../../http/company-access.js";
import { sessionOf } from "../../http/require-session.js";
import {
  deletePushSubscription,
  getPushStatus,
  sendTestPush,
  updatePushPreferences,
  upsertPushSubscription,
} from "./push.service.js";

export function getPushStatusController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    const endpoint =
      typeof req.query.endpoint === "string" ? req.query.endpoint : undefined;
    res.json(
      await getPushStatus(
        ctx,
        sessionOf(req),
        await resolveCompanyAccess(ctx, req),
        endpoint,
      ),
    );
  };
}

export function upsertPushSubscriptionController(
  ctx: AppContext,
): RequestHandler {
  return async (req, res) => {
    res.json(await upsertPushSubscription(ctx, sessionOf(req), req.body));
  };
}

export function deletePushSubscriptionController(
  ctx: AppContext,
): RequestHandler {
  return async (req, res) => {
    const input =
      req.body && typeof req.body === "object" && "endpoint" in req.body
        ? req.body
        : { endpoint: req.query.endpoint };
    res.json(await deletePushSubscription(ctx, sessionOf(req), input));
  };
}

export function updatePushPreferencesController(
  ctx: AppContext,
): RequestHandler {
  return async (req, res) => {
    res.json(
      await updatePushPreferences(
        ctx,
        await resolveCompanyAccess(ctx, req),
        req.body,
      ),
    );
  };
}

export function sendTestPushController(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    res.json(await sendTestPush(ctx, sessionOf(req), req.body));
  };
}
