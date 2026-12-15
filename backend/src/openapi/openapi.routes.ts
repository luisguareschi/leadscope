import { Scalar } from "@scalar/express-api-reference";
import { Router, type Express, type Request } from "express";
import { buildOpenApiDocumentFromApp, type OpenApiDocument } from "./index.js";

function baseUrlOf(req: Request): string {
  const host = req.get("host");
  if (!host) return "http://localhost:3001";
  return `${req.protocol}://${host}`;
}

export function openapiRoutes(app: Express): Router {
  const router = Router();
  let cachedDoc: OpenApiDocument | null = null;

  router.get("/openapi.json", (req, res) => {
    cachedDoc ??= buildOpenApiDocumentFromApp(app);
    res.json({
      ...cachedDoc,
      servers: [
        { url: baseUrlOf(req), description: "Servidor local / actual" },
      ],
    });
  });

  router.get(
    "/",
    Scalar({
      pageTitle: "LeadScope API Reference",
      url: "/docs/openapi.json",
      theme: "default",
      persistAuth: true,
    }),
  );

  return router;
}
