import type {
  IRouter,
  Request,
  RequestHandler,
  Response,
  Router,
} from "express";
import type { z } from "zod";
import type {
  AuthScheme,
  BodyContentType,
  BodySpec,
  EndpointSpecMeta,
  MountMeta,
  MultiBodyEntry,
  TagName,
} from "../openapi/types.js";

export const ENDPOINT_META = Symbol("leadscope.endpoint.meta");
export const MOUNT_META = Symbol("leadscope.mount.meta");

export type DocumentedHandler = RequestHandler & {
  [ENDPOINT_META]: EndpointSpecMeta;
};

export type MountedRouter = Router & {
  [MOUNT_META]?: MountMeta;
};

type EndpointMetadataOptions = {
  /** Concise Spanish summary using neutral Spanish (tú / infinitive). */
  summary: string;
  description?: string;
  tag?: TagName;
  auth?: AuthScheme;
  params?: z.ZodType;
  query?: z.ZodType;
  headers?: z.ZodType;
  body?: BodySpec | z.ZodType;
  bodies?: Partial<Record<BodyContentType, MultiBodyEntry>>;
  bodyDescription?: string;
  bodyRequired?: boolean;
  statuses?: readonly number[];
  responseContentType?: string;
  responseDescription?: string;
};

export type JsonEndpointOptions<TResult> =
  | (EndpointMetadataOptions & {
      status?: number;
      handler: (req: Request, res: Response) => TResult | Promise<TResult>;
      rawHandler?: never;
    })
  | (EndpointMetadataOptions & {
      status: (result: TResult) => number;
      statuses: readonly [number, ...number[]];
      handler: (req: Request, res: Response) => TResult | Promise<TResult>;
      rawHandler?: never;
    });

export type RawEndpointOptions = EndpointMetadataOptions & {
  rawHandler: (req: Request, res: Response) => unknown | Promise<unknown>;
  handler?: never;
  status?: never;
};

/**
 * Mounts a child Express Router onto a parent app or router while recording its
 * mount prefix and optional default OpenAPI `tag` and `auth` for route discovery.
 */
export function mountRouter(
  parent: IRouter,
  prefix: string,
  child: Router,
  meta: Omit<MountMeta, "prefix">,
  ...middlewares: RequestHandler[]
): void {
  (child as MountedRouter)[MOUNT_META] = { prefix, ...meta };
  parent.use(prefix, ...middlewares, child);
}

function buildMeta(
  operationId: string,
  options: EndpointMetadataOptions,
  statuses: readonly number[],
  isRaw: boolean,
): EndpointSpecMeta {
  return {
    operationId,
    summary: options.summary,
    ...(options.description !== undefined
      ? { description: options.description }
      : {}),
    ...(options.tag !== undefined ? { tag: options.tag } : {}),
    ...(options.auth !== undefined ? { auth: options.auth } : {}),
    ...(options.params !== undefined ? { params: options.params } : {}),
    ...(options.query !== undefined ? { query: options.query } : {}),
    ...(options.headers !== undefined ? { headers: options.headers } : {}),
    ...(options.body !== undefined ? { body: options.body } : {}),
    ...(options.bodies !== undefined ? { bodies: options.bodies } : {}),
    ...(options.bodyDescription !== undefined
      ? { bodyDescription: options.bodyDescription }
      : {}),
    ...(options.bodyRequired !== undefined
      ? { bodyRequired: options.bodyRequired }
      : {}),
    statuses,
    ...(options.responseContentType !== undefined
      ? { responseContentType: options.responseContentType }
      : {}),
    ...(options.responseDescription !== undefined
      ? { responseDescription: options.responseDescription }
      : {}),
    isRaw,
  };
}

export function defineEndpoint<TResult>(
  operationId: string,
  options: JsonEndpointOptions<TResult>,
): DocumentedHandler;
export function defineEndpoint(
  operationId: string,
  options: RawEndpointOptions,
): DocumentedHandler;
export function defineEndpoint<TResult>(
  operationId: string,
  options: JsonEndpointOptions<TResult> | RawEndpointOptions,
): DocumentedHandler {
  if ("rawHandler" in options && typeof options.rawHandler === "function") {
    const rawOptions = options as RawEndpointOptions;
    const statuses =
      rawOptions.statuses && rawOptions.statuses.length > 0
        ? rawOptions.statuses
        : [200];
    const handler: RequestHandler = async (req, res) => {
      await rawOptions.rawHandler(req, res);
    };
    const documented = handler as DocumentedHandler;
    documented[ENDPOINT_META] = buildMeta(
      operationId,
      rawOptions,
      statuses,
      true,
    );
    return documented;
  }

  const jsonOptions = options as JsonEndpointOptions<TResult>;
  const statuses =
    jsonOptions.statuses && jsonOptions.statuses.length > 0
      ? jsonOptions.statuses
      : typeof jsonOptions.status === "number"
        ? [jsonOptions.status]
        : [200];

  const handler: RequestHandler = async (req, res) => {
    const result = await jsonOptions.handler(req, res);
    if (res.headersSent) return;
    const code =
      typeof jsonOptions.status === "function"
        ? jsonOptions.status(result)
        : (jsonOptions.status ?? 200);
    if (code === 204) {
      res.status(204).end();
    } else {
      res.status(code).json(result);
    }
  };

  const documented = handler as DocumentedHandler;
  documented[ENDPOINT_META] = buildMeta(
    operationId,
    jsonOptions,
    statuses,
    false,
  );
  return documented;
}

export type { EndpointSpecMeta, MountMeta };
