import type { RequestHandler } from "express";
import type { AppContext } from "../../context.js";
import { parseInput } from "../../http/validate.js";
import { getMetrics } from "../metrics/get-metrics.service.js";
import {
  metricsRangeQuerySchema,
  parseMetricsInput,
} from "../metrics/metrics-range.js";
import { companyIdParamsSchema } from "./admin-params.js";

/**
 * Platform-admin company metrics endpoint (`/internal/admin/companies/:companyId/metrics`).
 * Always loads the requested `:companyId` regardless of `X-Company-Id` or operator memberships.
 */
export function getAdminCompanyMetricsController(
  ctx: AppContext,
): RequestHandler {
  return async (req, res) => {
    const { companyId } = parseInput(companyIdParamsSchema, req.params);
    const query = parseMetricsInput(metricsRangeQuerySchema, {
      from: req.query.from,
      to: req.query.to,
    });
    res.json(await getMetrics(ctx, companyId, query));
  };
}
