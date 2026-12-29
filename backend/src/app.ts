import cors from "cors";
import express, { type Express, type RequestHandler } from "express";
import type { AppContext } from "./context.js";
import { adminRoutes } from "./features/admin/admin.routes.js";
import { assistantTestRoutes } from "./features/assistant-test/assistant-test.routes.js";
import { billingRoutes } from "./features/billing/billing.routes.js";
import { companiesRoutes } from "./features/companies/companies.routes.js";
import { formLeadsRoutes } from "./features/form-leads/form-leads.routes.js";
import { integrationsRoutes } from "./features/integrations/integrations.routes.js";
import { kapsoWebhookRoutes } from "./features/kapso-webhook/kapso-webhook.routes.js";
import { knowledgeRoutes } from "./features/knowledge/knowledge.routes.js";
import { meRoutes } from "./features/me/me.routes.js";
import { metricsRoutes } from "./features/metrics/metrics.routes.js";
import { pushRoutes } from "./features/push/push.routes.js";
import { secretsRoutes } from "./features/secrets/secrets.routes.js";
import { settingsRoutes } from "./features/settings/settings.routes.js";
import { threadsRoutes } from "./features/threads/threads.routes.js";
import { whatsappConnectionRoutes } from "./features/whatsapp-connection/whatsapp-connection.routes.js";
import {
  COMPANY_ID_HEADER,
  requireCompanyAccess,
} from "./http/company-access.js";
import { errorHandler } from "./http/error-handler.js";
import { backofficeCors } from "./http/panel-origin.js";
import { requirePlatformAdmin } from "./http/platform-admin.js";
import { requireSession } from "./http/require-session.js";

export function requestLogger(logger: AppContext["logger"]): RequestHandler {
  return (req, res, next) => {
    const started = Date.now();
    res.on("finish", () => {
      const path = req.originalUrl.split("?")[0];
      const fields = {
        method: req.method,
        path,
        status: res.statusCode,
        ms: Date.now() - started,
      };
      if (res.statusCode >= 500) {
        logger.error(fields, "request");
      } else if (res.statusCode >= 400) {
        logger.warn(fields, "request");
      } else if (path === "/health" || path === "/health/") {
        logger.debug(fields, "request");
      } else {
        logger.info(fields, "request");
      }
    });
    next();
  };
}

export function createApp(ctx: AppContext): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(requestLogger(ctx.logger));

  app.get("/health", async (_req, res) => {
    await ctx.db.$queryRaw`SELECT 1`;
    res.json({ ok: true });
  });

  // Called by Kapso and by the company's CRM, not by the browser: no CORS, their own verification.
  app.use("/webhooks/kapso", kapsoWebhookRoutes(ctx));
  app.use("/hooks/crm/form-lead", formLeadsRoutes(ctx));

  const backoffice = express.Router();
  backoffice.use(
    cors({
      origin: backofficeCors(ctx.env),
      allowedHeaders: ["Authorization", "Content-Type", COMPANY_ID_HEADER],
    }),
  );
  backoffice.use("/knowledge/documents", express.json({ limit: "2mb" }));
  backoffice.use(express.json({ limit: "100kb" }));
  backoffice.use(requireSession(ctx));
  backoffice.use("/me", meRoutes(ctx));
  backoffice.use("/push", pushRoutes(ctx));
  const company = requireCompanyAccess(ctx);
  backoffice.use("/threads", company, threadsRoutes(ctx));
  backoffice.use("/knowledge", company, knowledgeRoutes(ctx));
  backoffice.use("/secrets", company, secretsRoutes(ctx));
  backoffice.use("/settings", company, settingsRoutes(ctx));
  backoffice.use("/whatsapp", company, whatsappConnectionRoutes(ctx));
  backoffice.use("/integrations", company, integrationsRoutes(ctx));
  backoffice.use("/assistant-test", company, assistantTestRoutes(ctx));
  backoffice.use("/billing", company, billingRoutes(ctx));
  backoffice.use("/metrics", metricsRoutes(ctx));
  backoffice.use("/companies", requirePlatformAdmin(ctx), companiesRoutes(ctx));
  backoffice.use("/admin", requirePlatformAdmin(ctx), adminRoutes(ctx));
  app.use("/internal", backoffice);

  app.use(errorHandler(ctx));
  return app;
}
