import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type VisibilityState } from '@tanstack/react-table';
import { DropdownMenu as M } from 'radix-ui';
import { useEffect, useState, type ReactNode } from 'react';
import { useLocation, useNavigation } from 'react-router';
import type { PageMeta } from '@/api/client';
import { ErrorState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { CheckIcon, ChevronLeft, ChevronRight, SearchIcon, SortAscIcon, SortDescIcon, SortIcon } from '@/constants/icons';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useLocalState } from '@/hooks/use-local-state';
import { cn } from '@/utils/cn';

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- signature fixed by the library
  interface ColumnMeta<TData, TValue> {
    /** Right-aligned, tabular digits. */
    numeric?: boolean;
    /** Backend sort key; the header becomes a sort button ("-key" = descending). */
    sortKey?: string;
    /** May be hidden from the Columns menu (default true; the first column never). */
    hideable?: boolean;
    /** Header text for the Columns menu when the header is not a string. */
    label?: string;
    className?: string;
  }
}

export interface DataTableProps<T> {
  /** Stable id: remembers hidden columns in this browser. */
  id: string;
  caption: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- column helpers give each column its own value type
  columns: ColumnDef<T, any>[];
  data: T[] | undefined;
  meta?: PageMeta | undefined;
  isLoading: boolean;
  error?: unknown;
  onRetry?: () => void;
  sort?: string | undefined;
  onSortChange?: (sort: string | undefined) => void;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  empty: ReactNode;
  toolbar?: ReactNode;
  rowKey: (row: T) => string;
  /** Extra classes for a row (e.g. void rows muted). */
  rowClassName?: (row: T) => string | undefined;
}

const PAGE_SIZES = [10, 25, 50, 100];

/**
 * Server-side table: the backend paginates, sorts and filters; this renders the
 * current page with loading, empty and error states and accessible headers.
 */
export function DataTable<T>({ id, caption, columns, data, meta, isLoading, error, onRetry, sort, onSortChange, onPageChange, onPageSizeChange, empty, toolbar, rowKey, rowClassName }: DataTableProps<T>) {
  const [hidden, setHidden] = useLocalState<string>(`cb-table-${id}-hidden`, '');
  const visibility: VisibilityState = Object.fromEntries(hidden.split(',').filter(Boolean).map((c) => [c, false]));
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table is used without the React Compiler
  const table = useReactTable({
    data: data ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    manualSorting: true,
    state: { columnVisibility: visibility },
    getRowId: (row) => rowKey(row),
  });

  const hideable = table.getAllLeafColumns().filter((c, i) => i > 0 && c.columnDef.meta?.hideable !== false);
  const visibleCount = table.getVisibleLeafColumns().length;

  return (
    <div className="rounded-lg border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{toolbar}</div>
        {hideable.length > 0 && (
          <M.Root>
            <M.Trigger asChild>
              <Button variant="secondary" size="sm">
                Columns
              </Button>
            </M.Trigger>
            <M.Portal>
              <M.Content align="end" sideOffset={6} className="z-(--z-popover) min-w-48 rounded-md border border-border bg-surface-elevated p-1 shadow-popover">
                <M.Label className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">Show columns</M.Label>
                {hideable.map((c) => (
                  <M.CheckboxItem
                    key={c.id}
                    checked={c.getIsVisible()}
                    onSelect={(e) => { e.preventDefault(); }}
                    onCheckedChange={(v) => {
                      const set = new Set(hidden.split(',').filter(Boolean));
                      if (v) set.delete(c.id);
                      else set.add(c.id);
                      setHidden([...set].join(','));
                    }}
                    className="flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1.5 text-sm text-foreground outline-none data-highlighted:bg-surface-hover"
                  >
                    <span className="flex size-4 items-center justify-center rounded-sm border border-input">
                      <M.ItemIndicator>
                        <CheckIcon className="size-3" aria-hidden="true" />
                      </M.ItemIndicator>
                    </span>
                    {c.columnDef.meta?.label ?? (typeof c.columnDef.header === 'string' ? c.columnDef.header : c.id)}
                  </M.CheckboxItem>
                ))}
              </M.Content>
            </M.Portal>
          </M.Root>
        )}
      </div>

      {error ? (
        <ErrorState error={error} onRetry={onRetry} />
      ) : (
        <div className="w-full overflow-x-auto scrollbar-thin">
          <table className="w-full border-collapse text-sm" aria-busy={isLoading || undefined}>
            <caption className="sr-only">{caption}</caption>
            <thead className="bg-surface-muted">
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id} className="border-b border-border">
                  {hg.headers.map((h) => {
                    const m = h.column.columnDef.meta;
                    const key = m?.sortKey;
                    const state = key && sort === key ? 'ascending' : key && sort === `-${key}` ? 'descending' : 'none';
                    const label = flexRender(h.column.columnDef.header, h.getContext());
                    return (
                      <th
                        key={h.id}
                        scope="col"
                        aria-sort={key ? state : undefined}
                        className={cn('h-10 px-4 text-left text-xs font-semibold tracking-wide whitespace-nowrap text-muted-foreground uppercase', m?.numeric && 'text-right', m?.className)}
                      >
                        {key && onSortChange ? (
                          <button
                            type="button"
                            className={cn('inline-flex items-center gap-1 uppercase hover:text-foreground', m.numeric && 'flex-row-reverse')}
                            onClick={() => { onSortChange(state === 'ascending' ? `-${key}` : state === 'descending' ? undefined : key); }}
                          >
                            {label}
                            {state === 'ascending' ? <SortAscIcon className="size-3.5" aria-hidden="true" /> : state === 'descending' ? <SortDescIcon className="size-3.5" aria-hidden="true" /> : <SortIcon className="size-3.5 opacity-50" aria-hidden="true" />}
                          </button>
                        ) : (
                          label
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {isLoading &&
                Array.from({ length: 6 }, (_, i) => (
                  <tr key={i} className="border-b border-border last:border-b-0">
                    {Array.from({ length: visibleCount }, (__, j) => (
                      <td key={j} className="px-4 py-3.5">
                        <Skeleton className="h-4 w-full max-w-40" />
                      </td>
                    ))}
                  </tr>
                ))}
              {!isLoading &&
                table.getRowModel().rows.map((r) => (
                  <tr key={r.id} className={cn('border-b border-border last:border-b-0 hover:bg-surface-muted', rowClassName?.(r.original))}>
                    {r.getVisibleCells().map((c) => (
                      <td key={c.id} className={cn('px-4 py-3 align-middle text-foreground', c.column.columnDef.meta?.numeric && 'tabular text-right whitespace-nowrap', c.column.columnDef.meta?.className)}>
                        {flexRender(c.column.columnDef.cell, c.getContext())}
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
          {!isLoading && (data?.length ?? 0) === 0 && <div className="border-t border-border">{empty}</div>}
        </div>
      )}

      {meta && meta.total > 0 && !error && <Pagination meta={meta} onPageChange={onPageChange} onPageSizeChange={onPageSizeChange} />}
    </div>
  );
}

export function Pagination({ meta, onPageChange, onPageSizeChange }: { meta: PageMeta; onPageChange: ((p: number) => void) | undefined; onPageSizeChange: ((s: number) => void) | undefined }) {
  const from = (meta.page - 1) * meta.pageSize + 1;
  const to = Math.min(meta.total, meta.page * meta.pageSize);
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-[13px] text-muted-foreground">
      <p aria-live="polite">
        Showing <span className="font-medium text-foreground">{from}</span>–<span className="font-medium text-foreground">{to}</span> of{' '}
        <span className="font-medium text-foreground">{meta.total}</span>
      </p>
      <div className="flex items-center gap-3">
        {onPageSizeChange && (
          <label className="flex items-center gap-2">
            Rows per page
            <NativeSelect className="h-8 w-20" value={meta.pageSize} onChange={(e) => { onPageSizeChange(Number(e.target.value)); }}>
              {PAGE_SIZES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </NativeSelect>
          </label>
        )}
        <span>
          Page {meta.page} of {Math.max(1, meta.totalPages)}
        </span>
        <div className="flex gap-1">
          <Button variant="secondary" size="icon-sm" aria-label="Previous page" disabled={meta.page <= 1} onClick={() => onPageChange?.(meta.page - 1)}>
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button variant="secondary" size="icon-sm" aria-label="Next page" disabled={meta.page >= meta.totalPages} onClick={() => onPageChange?.(meta.page + 1)}>
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      </div>
    </nav>
  );
}

/** Debounced search box bound to the list's `search` URL parameter. */
export function TableSearch({ value, onChange, placeholder = 'Search', label }: { value: string; onChange: (v: string) => void; placeholder?: string; label: string }) {
  const [text, setText] = useState(value);
  // Follow outside changes (e.g. "Clear filters") without an effect.
  const [outside, setOutside] = useState(value);
  if (value !== outside) {
    setOutside(value);
    setText(value);
  }
  const debounced = useDebouncedValue(text, 300);
  // While the user is already opening another page (a row was clicked before the search settled),
  // applying the search would change this page's address and cancel that navigation.
  const location = useLocation();
  const navigation = useNavigation();
  const leaving = navigation.state !== 'idle' && navigation.location.pathname !== location.pathname;
  useEffect(() => {
    if (!leaving && debounced !== value) onChange(debounced);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to the debounced text
  }, [debounced]);
  return (
    <div className="relative w-full max-w-xs">
      <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input type="search" value={text} onChange={(e) => { setText(e.target.value); }} placeholder={placeholder} aria-label={label} className="h-8 pl-9" />
    </div>
  );
}

/** A compact filter select for table toolbars. */
export function TableFilter({ label, value, onChange, options, includeAll = true }: { label: string; value: string | undefined; onChange: (v: string | undefined) => void; options: readonly { value: string; label: string }[]; includeAll?: boolean }) {
  return (
    <NativeSelect aria-label={label} className="h-8 w-auto min-w-36" value={value ?? ''} onChange={(e) => { onChange(e.target.value || undefined); }}>
      {includeAll && <option value="">{label}: all</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </NativeSelect>
  );
}

/** From/to date filter pair for table toolbars. */
export function DateRangeFilter({ from, to, onChange }: { from: string | undefined; to: string | undefined; onChange: (range: { from?: string; to?: string }) => void }) {
  return (
    <div className="flex items-center gap-1.5">
      <Input type="date" aria-label="From date" className="h-8 w-38" value={from ?? ''} onChange={(e) => { onChange({ from: e.target.value || undefined, to }); }} />
      <span className="text-muted-foreground" aria-hidden="true">–</span>
      <Input type="date" aria-label="To date" className="h-8 w-38" value={to ?? ''} onChange={(e) => { onChange({ from, to: e.target.value || undefined }); }} />
    </div>
  );
}
