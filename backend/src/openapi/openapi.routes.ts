import { Router, type Express, type RequestHandler } from "express";
import type { OpenApiDocument } from "./build-document.js";

export function openapiRoutes(app: Express): Router {
  const router = Router();
  let docPromise: Promise<OpenApiDocument> | null = null;
  let scalarHandlerPromise: Promise<RequestHandler> | null = null;

  router.get("/openapi.json", async (_req, res) => {
    docPromise ??= import("./build-document.js").then(
      ({ buildOpenApiDocumentFromApp }) =>
        buildOpenApiDocumentFromApp(app, { serverUrl: "/" }),
    );
    res.json(await docPromise);
  });

  router.get("/", async (req, res, next) => {
    scalarHandlerPromise ??= import("@scalar/express-api-reference").then(
      ({ Scalar }) =>
        Scalar({
          pageTitle: "LeadScope API Reference",
          url: "/docs/openapi.json",
          theme: "default",
          persistAuth: true,
        }) as RequestHandler,
    );
    const handler = await scalarHandlerPromise;
    handler(req, res, next);
  });

  return router;
}
