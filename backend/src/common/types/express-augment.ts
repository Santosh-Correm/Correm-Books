import type { AuthContext } from '../../platform/session/session.service.js';
import type { TenantContext } from '../../database/tenant-context.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express request augmentation
  namespace Express {
    interface Request {
      /** Correlation id for logs and error responses (X-Request-Id). */
      requestId: string;
      /** Exact request body bytes, kept for signature verification. */
      rawBody?: Buffer;
      /** Set by requireSession. */
      auth?: AuthContext;
      /** Set by requireOrganisationAccess: organisation, membership, role and tenant database. */
      tenant?: TenantContext;
    }
  }
}

export {};
