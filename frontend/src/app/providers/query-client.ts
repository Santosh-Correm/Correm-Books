import { MutationCache, QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/errors';

/**
 * Server state lives in TanStack Query. Reads retry twice on network or server
 * errors only (never on 4xx); mutations never retry automatically — money must
 * not move twice. Idempotent money endpoints get an Idempotency-Key instead.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 10 * 60_000,
        refetchOnWindowFocus: false,
        retry: (count, err) => {
          if (err instanceof ApiError && (err.status >= 400 && err.status < 500)) return false;
          if (err instanceof DOMException && err.name === 'AbortError') return false;
          return count < 2;
        },
      },
      mutations: { retry: false },
    },
    mutationCache: new MutationCache(),
  });
}
