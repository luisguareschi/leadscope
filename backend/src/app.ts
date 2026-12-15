import cors from "cors";
import express, { type Express, type RequestHandler } from "express";
import type { AppContext } from "./context.js";
import { assistantTestRoutes } from "./features/assistant-test/assistant-test.routes.js";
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
import { defineEndpoint, mountRouter } from "./http/endpoint.js";
import { errorHandler } from "./http/error-handler.js";
import { backofficeCors } from "./http/panel-origin.js";
import { requirePlatformAdmin } from "./http/platform-admin.js";
import { requireSession } from "./http/require-session.js";
import { openapiRoutes } from "./openapi/openapi.routes.js";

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

  app.get(
    "/health",
    defineEndpoint("getHealth", {
      summary: "Comprobar estado del servicio y la base de datos",
      tag: "Health",
      auth: "none",
      handler: async () => {
        await ctx.db.$queryRaw`SELECT 1`;
        return { ok: true };
      },
    }),
  );

  // Called by Kapso and by the company's CRM, not by the browser: no CORS, their own verification.
  mountRouter(app, "/webhooks/kapso", kapsoWebhookRoutes(ctx), {
    tag: "Webhooks",
    auth: "kapsoWebhook",
  });
  mountRouter(app, "/hooks/crm/form-lead", formLeadsRoutes(ctx), {
    tag: "Webhooks",
    auth: "formLeadSecret",
  });

  const backoffice = express.Router();
  backoffice.use(
    cors({
      origin: backofficeCors(ctx.env),
      allowedHeaders: ["Authorization", "Content-Type", COMPANY_ID_HEADER],
    }),
  );
  backoffice.use(express.json({ limit: "100kb" }));
  backoffice.use(requireSession(ctx));
  mountRouter(backoffice, "/me", meRoutes(ctx), {
    tag: "Session",
    auth: "bearerSession",
  });
  mountRouter(backoffice, "/push", pushRoutes(ctx), {
    tag: "Push",
    auth: "bearerSession",
  });
  const company = requireCompanyAccess(ctx);
  mountRouter(
    backoffice,
    "/threads",
    threadsRoutes(ctx),
    { tag: "Threads", auth: "companyAccess" },
    company,
  );
  mountRouter(
    backoffice,
    "/knowledge",
    knowledgeRoutes(ctx),
    { tag: "Knowledge", auth: "companyAccess" },
    company,
  );
  mountRouter(
    backoffice,
    "/secrets",
    secretsRoutes(ctx),
    { tag: "Secrets", auth: "companyAccess" },
    company,
  );
  mountRouter(
    backoffice,
    "/settings",
    settingsRoutes(ctx),
    { tag: "Settings", auth: "companyAccess" },
    company,
  );
  mountRouter(
    backoffice,
    "/whatsapp",
    whatsappConnectionRoutes(ctx),
    { tag: "WhatsApp", auth: "companyAccess" },
    company,
  );
  mountRouter(
    backoffice,
    "/integrations",
    integrationsRoutes(ctx),
    { tag: "Integrations", auth: "companyAccess" },
    company,
  );
  mountRouter(
    backoffice,
    "/assistant-test",
    assistantTestRoutes(ctx),
    { tag: "Assistant Test", auth: "companyAccess" },
    company,
  );
  mountRouter(backoffice, "/metrics", metricsRoutes(ctx), {
    tag: "Metrics",
    auth: "bearerSession",
  });
  mountRouter(
    backoffice,
    "/companies",
    companiesRoutes(ctx),
    { tag: "Companies", auth: "platformAdmin" },
    requirePlatformAdmin(ctx),
  );
  mountRouter(app, "/internal", backoffice, {});

  if (ctx.env.NODE_ENV !== "production") {
    mountRouter(app, "/docs", openapiRoutes(app), {});
  }

  app.use(errorHandler(ctx));
  return app;
}
