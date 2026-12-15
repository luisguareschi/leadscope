import fs from "node:fs";
import path from "node:path";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import {
  buildOpenApiDocumentFromApp,
  extractResponseSchemas,
  findUndocumentedRoutes,
} from "../../src/openapi/index.js";
import { createTestContext } from "../support/harness.js";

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
  it("discovers every mounted Express route with zero undocumented handlers and infers TS response schemas", () => {
    const app = createApp(createTestContext());
    expect(findUndocumentedRoutes(app)).toEqual([]);

    const doc = buildOpenApiDocumentFromApp(app);
    const operations: Array<{
      method: string;
      path: string;
      operationId: string;
      responses: Record<
        string,
        {
          content?: Record<string, { schema?: Record<string, unknown> }>;
        }
      >;
    }> = [];

    for (const [path, pathItem] of Object.entries(doc.paths)) {
      for (const [method, rawOp] of Object.entries(pathItem)) {
        const op = rawOp as {
          operationId: string;
          responses: Record<
            string,
            { content?: Record<string, { schema?: Record<string, unknown> }> }
          >;
        };
        operations.push({
          method,
          path,
          operationId: op.operationId,
          responses: op.responses,
        });
      }
    }

    expect(operations.length).toBeGreaterThan(0);

    const extracted = extractResponseSchemas();
    const jsonOperations: string[] = [];
    const weakJsonResponses: string[] = [];
    for (const op of operations) {
      const successResponse = op.responses["200"] ?? op.responses["201"];
      const jsonSchema = successResponse?.content?.["application/json"]?.schema;
      if (successResponse?.content?.["application/json"]) {
        jsonOperations.push(op.operationId);
        const isWeak =
          !jsonSchema ||
          Object.keys(jsonSchema).length === 0 ||
          (jsonSchema.type === "object" &&
            !jsonSchema.properties &&
            !jsonSchema.additionalProperties);
        if (isWeak) {
          weakJsonResponses.push(`${op.operationId} (${op.method} ${op.path})`);
        }
      }
    }
    expect(weakJsonResponses).toEqual([]);
    expect(extracted.size).toBe(jsonOperations.length);

    expect(doc.paths["/health"]?.get).toMatchObject({
      operationId: "getHealth",
      tags: ["Health"],
      security: [],
      responses: {
        "200": {
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { ok: { type: "boolean" } },
                required: ["ok"],
              },
            },
          },
        },
      },
    });

    expect(doc.paths["/internal/threads/{id}"]?.get).toMatchObject({
      operationId: "getThread",
      tags: ["Threads"],
      responses: {
        "200": {
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  thread: {
                    type: "object",
                    properties: {
                      id: { type: "string" },
                      source: { type: "string", enum: ["whatsapp", "form"] },
                      botActivity: {
                        type: "string",
                        enum: ["active", "paused", "needs_human"],
                      },
                    },
                  },
                  messages: { type: "array" },
                },
              },
            },
          },
        },
      },
    });

    expect(
      Object.keys(
        (
          doc.paths["/internal/threads/{id}/messages"]?.post as {
            requestBody?: { content?: Record<string, unknown> };
          }
        )?.requestBody?.content ?? {},
      ).sort(),
    ).toEqual(["application/json", "multipart/form-data"]);

    expect(
      (
        doc.paths["/internal/knowledge/files/{id}/download"]?.get as {
          responses?: {
            "200"?: { content?: Record<string, unknown> };
          };
        }
      )?.responses?.["200"]?.content,
    ).toEqual({
      "application/octet-stream": {
        schema: { type: "string", format: "binary" },
      },
    });

    expect(
      (
        doc.paths["/internal/threads/{id}"]?.delete as {
          responses?: Record<string, unknown>;
        }
      )?.responses?.["204"],
    ).toBeDefined();
  });

  it("emits structurally valid OpenAPI 3.1.0 with no leaked $schema, unique operationIds, and valid $refs", () => {
    const app = createApp(createTestContext());
    const doc = buildOpenApiDocumentFromApp(app);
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

    for (const ref of collectRefsDeep(doc)) {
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
      { url: "/", description: "Servidor actual" },
    ]);
    expect(jsonRes.body.paths["/health"]?.get?.operationId).toBe("getHealth");

    const htmlRes = await request(app).get("/docs").expect(200);
    expect(htmlRes.headers["content-type"]).toContain("text/html");
    expect(htmlRes.text).toContain("/docs/openapi.json");
  });

  it("flags child routers mounted without mountRouter so prefixes cannot drift silently", () => {
    const app = express();
    const child = express.Router();
    child.get("/ping", (_req, res) => {
      res.json({ ok: true });
    });
    app.use("/raw-mount", child);

    expect(findUndocumentedRoutes(app)).toContain("UNMOUNTED_ROUTER under /");
  });

  it("never statically imports devDependencies from src/app.ts (safe after npm prune --omit=dev)", () => {
    const backendRoot = path.resolve(import.meta.dirname, "../..");
    const pkg = JSON.parse(
      fs.readFileSync(path.join(backendRoot, "package.json"), "utf8"),
    ) as { devDependencies?: Record<string, string> };
    const devDeps = new Set(Object.keys(pkg.devDependencies ?? {}));

    const visited = new Set<string>();
    const forbiddenHits: string[] = [];
    const staticImportRe =
      /^\s*import\s+(?!type\b)(?:[^'"]*?\s+from\s+)?["']([^"']+)["']/gm;

    function scanFile(filePath: string): void {
      if (visited.has(filePath) || !fs.existsSync(filePath)) return;
      visited.add(filePath);
      const source = fs.readFileSync(filePath, "utf8");
      for (const match of source.matchAll(staticImportRe)) {
        const spec = match[1]!;
        if (spec.startsWith(".")) {
          const resolvedJs = path.resolve(path.dirname(filePath), spec);
          const resolvedTs = resolvedJs.replace(/\.js$/, ".ts");
          scanFile(resolvedTs);
        } else {
          const pkgName = spec.startsWith("@")
            ? spec.split("/").slice(0, 2).join("/")
            : spec.split("/")[0]!;
          if (devDeps.has(pkgName)) {
            forbiddenHits.push(
              `${path.relative(backendRoot, filePath)} -> ${spec}`,
            );
          }
        }
      }
    }

    scanFile(path.join(backendRoot, "src/app.ts"));
    expect(forbiddenHits).toEqual([]);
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
