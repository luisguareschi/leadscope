import { z } from "zod";
import type { AppContext } from "../../context.js";
import { resolveCompanyAccess } from "../../http/company-access.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { isPlatformAdmin } from "../../http/platform-admin.js";
import { noPanelAccess, sessionOf } from "../../http/require-session.js";
import { badRequest, HttpError } from "../../lib/http-error.js";
import { getMetrics } from "./get-metrics.service.js";
import { metricsRangeQuerySchema, parseMetricsInput } from "./metrics-range.js";

const getMetricsQuerySchema = metricsRangeQuerySchema.extend({
  companyId: z.string().optional(),
});

function companyIdFromQuery(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function getMetricsController(ctx: AppContext): DocumentedHandler {
  return defineEndpoint("getMetrics", {
    summary: "Obtener métricas de una empresa",
    query: getMetricsQuerySchema,
    handler: async (req) => {
      const access = await resolveCompanyAccess(ctx, req);
      let companyId: string;
      if (access) {
        companyId = access.companyId;
      } else if (isPlatformAdmin(ctx.env, sessionOf(req).sessionEmail)) {
        const requested = companyIdFromQuery(req.query.companyId);
        if (!requested) throw badRequest("Elige una empresa.");
        companyId = requested;
      } else {
        throw new HttpError(
          403,
          noPanelAccess.error.message,
          noPanelAccess.error.code,
        );
      }
      const query = parseMetricsInput(metricsRangeQuerySchema, {
        from: req.query.from,
        to: req.query.to,
      });
      return getMetrics(ctx, companyId, query);
    },
  });
}
