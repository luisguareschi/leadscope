import type { AppContext } from "../../context.js";
import { defineEndpoint, type DocumentedHandler } from "../../http/endpoint.js";
import { getCompaniesMetrics } from "./get-companies-metrics.service.js";
import {
  companiesMetricsQuerySchema,
  parseMetricsInput,
} from "./metrics-range.js";

export function getCompaniesMetricsController(
  ctx: AppContext,
): DocumentedHandler {
  return defineEndpoint("getCompaniesMetrics", {
    summary: "Obtener métricas comparativas de todas las empresas",
    auth: "platformAdmin",
    query: companiesMetricsQuerySchema,
    handler: async (req) => {
      const query = parseMetricsInput(companiesMetricsQuerySchema, req.query);
      return getCompaniesMetrics(ctx, query);
    },
  });
}
