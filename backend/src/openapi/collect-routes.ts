import type { Express } from "express";
import {
  ENDPOINT_META,
  MOUNT_META,
  type EndpointSpecMeta,
  type MountMeta,
} from "../http/endpoint.js";
import type {
  AuthScheme,
  DiscoveredEndpoint,
  HttpMethod,
  TagName,
} from "./types.js";

const SUPPORTED_METHODS = new Set<string>([
  "get",
  "post",
  "put",
  "patch",
  "delete",
]);

const DOCS_PATHS = new Set<string>(["/docs", "/docs/openapi.json"]);

type RouteSubLayer = {
  method?: string;
  handle?: unknown;
};

type RouterHandle = {
  stack?: RouterLayer[];
  [MOUNT_META]?: MountMeta;
};

type RouterLayer = {
  route?: {
    path: string | string[];
    methods: Record<string, boolean>;
    stack?: RouteSubLayer[];
  };
  handle?: RouterHandle;
};

type ExpressWithRouter = Express & {
  router?: {
    stack?: RouterLayer[];
  };
};

export function normalizeOpenApiPath(raw: string): string {
  const collapsed = raw
    .replace(/\/+/g, "/")
    .replace(/:([a-zA-Z0-9_]+)/g, "{$1}");
  if (collapsed.length > 1 && collapsed.endsWith("/")) {
    return collapsed.slice(0, -1);
  }
  return collapsed || "/";
}

function getEndpointMeta(handle: unknown): EndpointSpecMeta | undefined {
  if (
    (typeof handle === "function" || (handle && typeof handle === "object")) &&
    ENDPOINT_META in handle
  ) {
    return (handle as { [ENDPOINT_META]?: EndpointSpecMeta })[ENDPOINT_META];
  }
  return undefined;
}

function findRouteEndpointMeta(
  routeStack: readonly RouteSubLayer[] | undefined,
  method: HttpMethod,
): EndpointSpecMeta | undefined {
  if (!routeStack) return undefined;
  for (const subLayer of routeStack) {
    if (subLayer.method && subLayer.method.toLowerCase() !== method) {
      continue;
    }
    const meta = getEndpointMeta(subLayer.handle);
    if (meta) return meta;
  }
  return undefined;
}

function walkAppRoutes(app: Express): {
  endpoints: DiscoveredEndpoint[];
  undocumented: string[];
} {
  const endpoints: DiscoveredEndpoint[] = [];
  const undocumented: string[] = [];
  const rootStack = (app as ExpressWithRouter).router?.stack ?? [];

  function walk(
    stack: readonly RouterLayer[],
    prefix: string,
    inheritedTag: TagName | undefined,
    inheritedAuth: AuthScheme | undefined,
  ): void {
    for (const layer of stack) {
      if (layer.route) {
        const paths = Array.isArray(layer.route.path)
          ? layer.route.path
          : [layer.route.path];
        for (const routePath of paths) {
          const fullPath = normalizeOpenApiPath(`${prefix}/${routePath}`);
          if (DOCS_PATHS.has(fullPath)) continue;

          for (const [rawMethod, enabled] of Object.entries(
            layer.route.methods,
          )) {
            if (!enabled) continue;
            const lowerMethod = rawMethod.toLowerCase();
            if (!SUPPORTED_METHODS.has(lowerMethod)) continue;
            const method = lowerMethod as HttpMethod;

            const meta = findRouteEndpointMeta(layer.route.stack, method);
            if (meta) {
              endpoints.push({
                method,
                path: fullPath,
                meta,
                ...(inheritedTag !== undefined ? { inheritedTag } : {}),
                ...(inheritedAuth !== undefined ? { inheritedAuth } : {}),
              });
            } else {
              undocumented.push(`${method.toUpperCase()} ${fullPath}`);
            }
          }
        }
      } else if (layer.handle && Array.isArray(layer.handle.stack)) {
        const mountMeta = layer.handle[MOUNT_META];
        if (!mountMeta) {
          undocumented.push(
            `UNMOUNTED_ROUTER under ${normalizeOpenApiPath(prefix || "/")}`,
          );
        }
        const nextPrefix = mountMeta?.prefix
          ? `${prefix}/${mountMeta.prefix}`
          : prefix;
        const nextTag = mountMeta?.tag ?? inheritedTag;
        const nextAuth = mountMeta?.auth ?? inheritedAuth;
        walk(layer.handle.stack, nextPrefix, nextTag, nextAuth);
      }
    }
  }

  walk(rootStack, "", undefined, undefined);
  return { endpoints, undocumented };
}

export function collectAppEndpoints(app: Express): DiscoveredEndpoint[] {
  return walkAppRoutes(app).endpoints;
}

export function findUndocumentedRoutes(app: Express): string[] {
  return walkAppRoutes(app).undocumented.sort();
}
