import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';

export interface ListParams {
  page: number;
  pageSize: number;
  search: string;
  sort: string | undefined;
  filters: Record<string, string>;
}

/**
 * List state (page, size, search, sort, filters) lives in the URL, so lists can
 * be bookmarked, shared and restored with the browser's back button.
 */
export function useListParams(filterKeys: readonly string[] = [], defaults: { pageSize?: number; sort?: string } = {}) {
  const [params, setParams] = useSearchParams();
  const value = useMemo<ListParams>(() => {
    const filters: Record<string, string> = {};
    for (const k of filterKeys) {
      const v = params.get(k);
      if (v) filters[k] = v;
    }
    return {
      page: Math.max(1, Number(params.get('page') ?? '1') || 1),
      pageSize: Math.min(200, Math.max(1, Number(params.get('pageSize') ?? String(defaults.pageSize ?? 25)) || 25)),
      search: params.get('search') ?? '',
      sort: params.get('sort') ?? defaults.sort,
      filters,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filterKeys is a static list per page
  }, [params, defaults.pageSize, defaults.sort]);

  const update = useCallback(
    (patch: Partial<{ page: number; pageSize: number; search: string; sort: string | undefined } & Record<string, string | number | undefined>>, resetPage = true) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v === undefined || v === '') next.delete(k);
            else next.set(k, String(v));
          }
          if (resetPage && !('page' in patch)) next.delete('page');
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const reset = useCallback(() => { setParams(new URLSearchParams(), { replace: true }); }, [setParams]);
  const activeFilterCount = Object.keys(value.filters).length + (value.search ? 1 : 0);
  return { ...value, update, reset, activeFilterCount };
}

/** The query object for a list endpoint: only defined values. */
export function listQuery(p: ListParams, extra: Record<string, string | number | boolean | undefined> = {}) {
  const q: Record<string, string | number | boolean> = { page: p.page, pageSize: p.pageSize };
  if (p.search) q.search = p.search;
  if (p.sort) q.sort = p.sort;
  for (const [k, v] of Object.entries({ ...p.filters, ...extra })) if (v !== undefined && v !== '') q[k] = v;
  return q;
}
