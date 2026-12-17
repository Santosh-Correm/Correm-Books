import type { OpenAPIRegistry, RouteConfig } from '@asteasolutions/zod-to-openapi';
import type { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import type { ZodType } from 'zod';
import { ERROR_DESCRIPTIONS, ErrorResponseSchema } from '../../openapi/registry.js';
import { z } from '../../openapi/zod.js';
import { validationFailed, type ErrorDetail } from '../errors/app-error.js';
import { PERMISSION, type PermissionTagged } from '../../platform/permissions/access.middleware.js';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type RouteRequest = NonNullable<RouteConfig['request']>;
type Infer<T> = T extends ZodType ? z.output<T> : undefined;

export interface EndpointInput<P, Q, B> {
  params: Infer<P>;
  query: Infer<Q>;
  body: Infer<B>;
}

/** What a handler returns: the payload for the `{ success, data, meta }` envelope, or nothing (204 / raw response). */
export type EndpointResult = { data: unknown; meta?: Record<string, unknown> } | undefined;

export interface EndpointSpec<P extends ZodType | undefined, Q extends ZodType | undefined, B extends ZodType | undefined> {
  method: Method;
  /** Express-style path relative to the router mount, e.g. "/audit-logs/:id". */
  path: string;
  summary: string;
  description?: string;
  tags: string[];
  /** Which credential the endpoint requires (documentation; enforcement is middleware). */
  auth: 'session' | 'suite-signature' | 'none';
  params?: P;
  query?: Q;
  body?: B;
  /** Documents a raw (non-JSON) request body of this media type, read by the route's own body parser. */
  binaryBody?: string;
  /** Success response. `schema` describes `data` inside the envelope. */
  success: { status: 200 | 201 | 204 | 302; description: string; schema?: ZodType; meta?: ZodType; contentType?: string };
  errors?: (keyof typeof ERROR_DESCRIPTIONS)[];
  /** Runs after authentication/validation-independent checks, e.g. requirePermission(). */
  middleware?: RequestHandler[];
  handler: (req: Request, input: EndpointInput<P, Q, B>, res: Response) => Promise<EndpointResult> | EndpointResult;
}

function issuesToDetails(error: z.ZodError, location: string): ErrorDetail[] {
  return error.issues.map((i) => ({
    path: [location, ...i.path.map(String)].join('.'),
    message: i.message,
    code: i.code,
  }));
}

function parsePart(schema: ZodType | undefined, value: unknown, location: string, details: ErrorDetail[]): unknown {
  if (!schema) return undefined;
  const result = schema.safeParse(value ?? {});
  if (!result.success) {
    details.push(...issuesToDetails(result.error, location));
    return undefined;
  }
  return result.data;
}

const toOpenApiPath = (p: string) => p.replace(/:([A-Za-z0-9_]+)/g, '{$1}');

/**
 * Registers an endpoint on an Express router AND in the OpenAPI registry from
 * the same definition, so documentation cannot drift from behaviour.
 */
export class ApiRouter {
  constructor(
    readonly router: Router,
    private readonly registry: OpenAPIRegistry,
    private readonly mountPath: string,
  ) {}

  endpoint<P extends ZodType | undefined = undefined, Q extends ZodType | undefined = undefined, B extends ZodType | undefined = undefined>(
    spec: EndpointSpec<P, Q, B>,
  ): void {
    this.document(spec);

    const run = async (req: Request, res: Response, next: NextFunction) => {
      const details: ErrorDetail[] = [];
      const params = parsePart(spec.params, req.params, 'params', details);
      const query = parsePart(spec.query, req.query, 'query', details);
      const body = parsePart(spec.body, req.body, 'body', details);
      if (details.length > 0) {
        next(validationFailed(details));
        return;
      }
      const result = await spec.handler(req, { params, query, body } as EndpointInput<P, Q, B>, res);
      if (res.headersSent) return;
      if (result === undefined) {
        res.status(spec.success.status === 204 ? 204 : spec.success.status).end();
        return;
      }
      res.status(spec.success.status).json(result.meta ? { success: true, data: result.data, meta: result.meta } : { success: true, data: result.data });
    };

    this.router[spec.method](spec.path, ...(spec.middleware ?? []), run);
  }

  private document(spec: EndpointSpec<ZodType | undefined, ZodType | undefined, ZodType | undefined>): void {
    const responses: RouteConfig['responses'] = {};
    const { success } = spec;
    if (success.status === 204 || success.status === 302) {
      responses[success.status] = { description: success.description };
    } else {
      const envelope = z.object({
        success: z.literal(true),
        data: success.schema ?? z.unknown(),
        ...(success.meta ? { meta: success.meta } : {}),
      });
      responses[success.status] = {
        description: success.description,
        content: { [success.contentType ?? 'application/json']: { schema: success.contentType ? z.string() : envelope } },
      };
    }
    for (const status of spec.errors ?? []) {
      responses[status] = {
        description: ERROR_DESCRIPTIONS[status] ?? 'Error',
        content: { 'application/json': { schema: ErrorResponseSchema } },
      };
    }
    const permissions = (spec.middleware ?? []).flatMap((m) => {
      const p = (m as PermissionTagged)[PERMISSION];
      return p ? [p] : [];
    });
    const security =
      spec.auth === 'session' ? [{ sessionCookie: [] }] : spec.auth === 'suite-signature' ? [{ suiteSignature: [] }] : [];
    this.registry.registerPath({
      method: spec.method,
      path: `${this.mountPath}${toOpenApiPath(spec.path)}`,
      summary: spec.summary,
      ...(spec.description ? { description: spec.description } : {}),
      tags: spec.tags,
      security,
      request: {
        ...(spec.params ? { params: spec.params as RouteRequest['params'] } : {}),
        ...(spec.query ? { query: spec.query as RouteRequest['query'] } : {}),
        ...(spec.body ? { body: { content: { 'application/json': { schema: spec.body } } } } : {}),
        ...(spec.binaryBody ? { body: { required: true, content: { [spec.binaryBody]: { schema: z.string().openapi({ format: 'binary' }) } } } } : {}),
      },
      responses,
      ...(permissions.length > 0 ? { 'x-permission': permissions.join(' | ') } : {}),
    });
  }
}
