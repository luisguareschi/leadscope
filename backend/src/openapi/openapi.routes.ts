import { Scalar } from "@scalar/express-api-reference";
import { Router, type Request } from "express";
import { buildOpenApiDocument } from "./index.js";

function baseUrlOf(req: Request): string {
  const host = req.get("host");
  if (!host) return "http://localhost:3001";
  return `${req.protocol}://${host}`;
}

export function openapiRoutes(): Router {
  const router = Router();

  router.get("/openapi.json", (req, res) => {
    res.json(buildOpenApiDocument({ serverUrl: baseUrlOf(req) }));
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
