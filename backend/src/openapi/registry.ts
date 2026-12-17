import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import type { AppConfig } from '../config/env.js';
import { z } from './zod.js';

export const ErrorResponseSchema = z
  .object({
    success: z.literal(false),
    error: z.object({
      code: z.string().openapi({ example: 'VALIDATION_FAILED' }),
      message: z.string(),
      details: z
        .union([
          z.array(z.object({ path: z.string().optional(), message: z.string(), code: z.string().optional() })),
          z.record(z.string(), z.unknown()),
        ])
        .nullable(),
      requestId: z.string(),
    }),
  })
  .openapi('ErrorResponse');

export const ERROR_DESCRIPTIONS: Record<number, string> = {
  400: 'Invalid request (VALIDATION_FAILED, BAD_REQUEST, IDEMPOTENCY_KEY_REQUIRED)',
  401: 'No valid session (UNAUTHENTICATED) or invalid suite signature (SIGNATURE_INVALID)',
  403: 'Not permitted (FORBIDDEN), no seat/subscription (NO_ACCESS) or cross-origin mutation (CSRF_REJECTED)',
  404: 'Not found in this organisation (RESOURCE_NOT_FOUND)',
  409: 'Conflict with current state (CONFLICT, DUPLICATE_RECORD, CONCURRENT_UPDATE, INVALID_STATE_TRANSITION)',
  410: 'Organisation deleted (ORGANISATION_DELETED)',
  413: 'Request body too large (PAYLOAD_TOO_LARGE)',
  422: 'Business rule violated (BUSINESS_RULE_VIOLATION) or idempotency key reused (IDEMPOTENCY_KEY_REUSED)',
  429: 'Too many requests (RATE_LIMITED)',
  503: 'Temporarily unavailable (SERVICE_UNAVAILABLE)',
};

export function createRegistry(): OpenAPIRegistry {
  const registry = new OpenAPIRegistry();
  registry.register('ErrorResponse', ErrorResponseSchema);
  registry.registerComponent('securitySchemes', 'sessionCookie', {
    type: 'apiKey',
    in: 'cookie',
    name: '__Host-cb_session',
    description: 'Server-side session established through Correm Suite SSO. Mutations also require header X-App-Request: 1.',
  });
  registry.registerComponent('securitySchemes', 'suiteSignature', {
    type: 'apiKey',
    in: 'header',
    name: 'X-Suite-Signature',
    description:
      'HMAC-SHA256 request signature with the app secret, plus X-Suite-App, X-Suite-Timestamp and X-Suite-Nonce headers. See docs/security/SECURITY_DESIGN.md.',
  });
  return registry;
}

export function buildOpenApiDocument(registry: OpenAPIRegistry, config: Pick<AppConfig, 'app'>) {
  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: `${config.app.name} API`,
      version: config.app.version,
      description:
        'CORREM BOOKS REST API. Business endpoints live under /api/v1 and are scoped to the signed-in organisation. ' +
        'Every response is an envelope: { success: true, data, meta? } or { success: false, error }. ' +
        'Amounts are decimal strings (e.g. "59000.00"); dates are YYYY-MM-DD.',
    },
    servers: [{ url: config.app.baseUrl }],
  });
}
