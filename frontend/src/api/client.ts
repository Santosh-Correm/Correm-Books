import createClient, { type Middleware } from 'openapi-fetch';
import { ApiError, toApiError } from './errors';
import type { paths } from './schema';
import { redirectToNoAccess, redirectToOrganisationDeleted, redirectToSignIn } from './session-redirect';

export const REQUEST_TIMEOUT_MS = 30_000;
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Adds the CSRF header the backend requires on every mutation, and a request id
 * the backend echoes in errors and logs (correlation).
 */
const headersMiddleware: Middleware = {
  onRequest({ request }) {
    if (MUTATING.has(request.method)) request.headers.set('X-App-Request', '1');
    if (!request.headers.has('X-Request-Id')) request.headers.set('X-Request-Id', crypto.randomUUID());
    return request;
  },
};

/** Session-level answers are handled once, here: sign in again, no access, organisation deleted. */
const sessionMiddleware: Middleware = {
  async onResponse({ request, response }) {
    if (response.status === 401 && !new URL(request.url).pathname.startsWith('/api/auth/dev/')) redirectToSignIn();
    if (response.status === 410) redirectToOrganisationDeleted();
    if (response.status === 403) {
      const body: unknown = await response.clone().json().catch(() => null);
      const err = toApiError(response, body);
      if (err.code === 'NO_ACCESS') {
        const d = err.details as { noAccessUrl?: string } | null;
        redirectToNoAccess(d?.noAccessUrl);
      }
    }
    return response;
  },
};

/** fetch with a timeout that also honours the caller's cancellation signal. */
async function fetchWithTimeout(input: Request): Promise<Response> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = AbortSignal.any([input.signal, timeout]);
  try {
    return await globalThis.fetch(new Request(input, { signal }));
  } catch (err) {
    if (timeout.aborted) throw new ApiError(0, 'TIMEOUT', 'The server took too long to answer.');
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK_ERROR', 'The server could not be reached. Check your connection and try again.');
  }
}

/** The one typed client for the CORREM BOOKS API (same origin; the session cookie is sent automatically). */
export const api = createClient<paths>({ baseUrl: '', credentials: 'same-origin', fetch: fetchWithTimeout });
api.use(headersMiddleware, sessionMiddleware);

// ---- unwrapping the { success, data, meta } envelope ---------------------------------

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface Page<T> {
  items: T[];
  meta: PageMeta;
}

interface Envelope<D> {
  data?: D;
  error?: unknown;
  response: Response;
}

/** Resolves to the envelope's `data`, or throws an ApiError. */
export async function unwrap<D extends { data: unknown }>(call: Promise<Envelope<D>>): Promise<D['data']> {
  const { data, error, response } = await call;
  if (error !== undefined || !data) throw toApiError(response, error);
  return data.data;
}

/** Resolves a paginated list to { items, meta }, or throws an ApiError. */
export async function unwrapPage<D extends { data: unknown[]; meta: PageMeta }>(call: Promise<Envelope<D>>): Promise<Page<D['data'][number]>> {
  const { data, error, response } = await call;
  if (error !== undefined || !data) throw toApiError(response, error);
  return { items: data.data, meta: data.meta };
}

/** For endpoints that answer 204 No Content. */
export async function unwrapEmpty(call: Promise<{ error?: unknown; response: Response }>): Promise<void> {
  const { error, response } = await call;
  if (!response.ok) throw toApiError(response, error);
}

/** Raw upload (attachments, statement CSV): same headers and session handling as the typed client. */
export async function uploadBinary<T>(url: string, body: Blob, extraHeaders: Record<string, string> = {}): Promise<T> {
  const request = new Request(url, {
    method: 'POST',
    body,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/octet-stream', 'X-App-Request': '1', 'X-Request-Id': crypto.randomUUID(), ...extraHeaders },
  });
  const response = await fetchWithTimeout(request);
  const json: unknown = await response.json().catch(() => null);
  if (response.status === 401) redirectToSignIn();
  if (!response.ok) throw toApiError(response, json);
  return (json as { data: T }).data;
}
