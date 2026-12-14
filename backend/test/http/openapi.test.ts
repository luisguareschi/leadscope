import express, { type Express } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { buildOpenApiDocument } from "../../src/openapi/index.js";
import { createTestContext } from "../support/harness.js";

type RouterLayer = {
  route?: {
    path: string | string[];
    methods: Record<string, boolean>;
  };
  handle?: {
    stack?: RouterLayer[];
  };
};

type ExpressWithRouter = Express & {
  router: {
    stack: RouterLayer[];
  };
};

type RouterPrototype = {
  use: (...args: unknown[]) => unknown;
};

function normalizePath(raw: string): string {
  const collapsed = raw
    .replace(/\/+/g, "/")
    .replace(/:([a-zA-Z0-9_]+)/g, "{$1}");
  if (collapsed.length > 1 && collapsed.endsWith("/")) {
    return collapsed.slice(0, -1);
  }
  return collapsed || "/";
}

function collectMountedRoutes(): Set<string> {
  const proto = express.Router.prototype as unknown as RouterPrototype;
  const originalUse = proto.use;
  const routerPrefixes = new Map<unknown, string>();

  function recordHandlers(prefix: string, items: unknown[]): void {
    for (const item of items) {
      if (Array.isArray(item)) {
        recordHandlers(prefix, item);
      } else if (
        typeof item === "function" &&
        Array.isArray((item as { stack?: unknown }).stack)
      ) {
        routerPrefixes.set(item, prefix);
      }
    }
  }

  proto.use = function patchedUse(...args: unknown[]) {
    const hasPath = typeof args[0] === "string";
    const prefix = hasPath ? (args[0] as string) : "";
    recordHandlers(prefix, hasPath ? args.slice(1) : args);
    return originalUse.apply(this, args);
  };

  let app: ExpressWithRouter;
  try {
    app = createApp(createTestContext()) as ExpressWithRouter;
  } finally {
    proto.use = originalUse;
  }

  const routes = new Set<string>();

  function walk(stack: RouterLayer[], prefix: string): void {
    for (const layer of stack) {
      if (layer.route) {
        const paths = Array.isArray(layer.route.path)
          ? layer.route.path
          : [layer.route.path];
        for (const routePath of paths) {
          const fullPath = normalizePath(`${prefix}/${routePath}`);
          if (fullPath === "/docs" || fullPath === "/docs/openapi.json") {
            continue;
          }
          for (const [method, enabled] of Object.entries(layer.route.methods)) {
            if (!enabled) continue;
            routes.add(`${method.toUpperCase()} ${fullPath}`);
          }
        }
      } else if (layer.handle && Array.isArray(layer.handle.stack)) {
        const mountPrefix = routerPrefixes.get(layer.handle) ?? "";
        walk(layer.handle.stack, `${prefix}/${mountPrefix}`);
      }
    }
  }

  walk(app.router.stack, "");
  return routes;
}

function collectDocumentRoutes(
  doc: ReturnType<typeof buildOpenApiDocument>,
): Set<string> {
  const routes = new Set<string>();
  for (const [path, pathItem] of Object.entries(doc.paths)) {
    for (const method of Object.keys(pathItem)) {
      routes.add(`${method.toUpperCase()} ${path}`);
    }
  }
  return routes;
}

function findKeysDeep(value: unknown, keyName: string, trail = ""): string[] {
  const hits: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      hits.push(...findKeysDeep(item, keyName, `${trail}[${index}]`));
    });
    return hits;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const nextTrail = trail ? `${trail}.${key}` : key;
      if (key === keyName) hits.push(nextTrail);
      hits.push(...findKeysDeep(entry, keyName, nextTrail));
    }
  }
  return hits;
}

function collectRefsDeep(value: unknown): string[] {
  const refs: string[] = [];
  if (Array.isArray(value)) {
    for (const item of value) refs.push(...collectRefsDeep(item));
    return refs;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (key === "$ref" && typeof entry === "string") {
        refs.push(entry);
      } else {
        refs.push(...collectRefsDeep(entry));
      }
    }
  }
  return refs;
}

function resolvePointer(doc: unknown, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined;
  const parts = ref
    .slice(2)
    .split("/")
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current: unknown = doc;
  for (const part of parts) {
    if (!current || typeof current !== "object" || !(part in current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

describe("OpenAPI 3.1 specification and Scalar docs", () => {
  it("matches every mounted Express route 1-to-1 with zero drift", () => {
    const expressRoutes = collectMountedRoutes();
    const docRoutes = collectDocumentRoutes(buildOpenApiDocument());

    const missingInOpenApi = [...expressRoutes]
      .filter((route) => !docRoutes.has(route))
      .sort();
    const staleInOpenApi = [...docRoutes]
      .filter((route) => !expressRoutes.has(route))
      .sort();

    expect(missingInOpenApi).toEqual([]);
    expect(staleInOpenApi).toEqual([]);
    expect(docRoutes.size).toBe(71);
  });

  it("emits structurally valid OpenAPI 3.1.0 with no leaked $schema, unique operationIds, and valid $refs", () => {
    const doc = buildOpenApiDocument();
    expect(doc.openapi).toBe("3.1.0");

    expect(findKeysDeep(doc.paths, "$schema")).toEqual([]);
    expect(findKeysDeep(doc.components.schemas, "$schema")).toEqual([]);

    const knownTags = new Set(doc.tags.map((tag) => tag.name));
    const knownSchemes = new Set(Object.keys(doc.components.securitySchemes));
    const operationIds = new Set<string>();

    for (const [path, pathItem] of Object.entries(doc.paths)) {
      const placeholders = [...path.matchAll(/\{([^}]+)\}/g)].map(
        (match) => match[1]!,
      );

      for (const [method, rawOperation] of Object.entries(pathItem)) {
        const operation = rawOperation as {
          operationId?: string;
          tags?: string[];
          parameters?: Array<{ name: string; in: string; required?: boolean }>;
          security?: Array<Record<string, unknown>>;
        };

        expect(
          operation.operationId,
          `${method.toUpperCase()} ${path} missing operationId`,
        ).toBeTruthy();
        expect(
          operationIds.has(operation.operationId!),
          `duplicate operationId: ${operation.operationId}`,
        ).toBe(false);
        operationIds.add(operation.operationId!);

        for (const tag of operation.tags ?? []) {
          expect(knownTags.has(tag as never), `unknown tag: ${tag}`).toBe(true);
        }

        for (const requirement of operation.security ?? []) {
          for (const scheme of Object.keys(requirement)) {
            expect(
              knownSchemes.has(scheme),
              `unknown security scheme: ${scheme}`,
            ).toBe(true);
          }
        }

        const pathParams = (operation.parameters ?? []).filter(
          (param) => param.in === "path",
        );
        const pathParamNames = pathParams.map((param) => param.name);

        expect(pathParamNames.sort()).toEqual([...placeholders].sort());
        for (const param of pathParams) {
          expect(param.required).toBe(true);
        }
      }
    }

    const refs = collectRefsDeep(doc);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(resolvePointer(doc, ref), `unresolved $ref: ${ref}`).toBeDefined();
    }
  });

  it("serves OpenAPI JSON and Scalar HTML in non-production environments", async () => {
    const app = createApp(createTestContext());

    const jsonRes = await request(app)
      .get("/docs/openapi.json")
      .set("Host", "localhost:3001")
      .expect(200);

    expect(jsonRes.headers["content-type"]).toContain("application/json");
    expect(jsonRes.body.openapi).toBe("3.1.0");
    expect(jsonRes.body.servers).toEqual([
      { url: "http://localhost:3001", description: "Servidor local / actual" },
    ]);

    const operationCount = Object.values(
      jsonRes.body.paths as Record<string, Record<string, unknown>>,
    ).reduce((sum, pathItem) => sum + Object.keys(pathItem).length, 0);
    expect(operationCount).toBe(71);

    const htmlRes = await request(app).get("/docs").expect(200);
    expect(htmlRes.headers["content-type"]).toContain("text/html");
    expect(htmlRes.text).toContain("/docs/openapi.json");
  });

  it("returns 404 for /docs and /docs/openapi.json in production", async () => {
    const prodApp = createApp(
      createTestContext({
        env: {
          NODE_ENV: "production",
          AUTH_MODE: "supabase",
          ALLOW_FAKE_INTEGRATIONS: "false",
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
        },
      }),
    );

    await request(prodApp).get("/docs").expect(404);
    await request(prodApp).get("/docs/openapi.json").expect(404);
  });
});
