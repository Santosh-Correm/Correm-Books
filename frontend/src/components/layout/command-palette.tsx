import { useQuery } from '@tanstack/react-query';
import { Command } from 'cmdk';
import { Dialog as D } from 'radix-ui';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, unwrapPage } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { allDestinations } from '@/app/navigation';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { CustomersIcon, DocumentIcon, ExpensesIcon, ItemsIcon, SearchIcon, VendorsIcon } from '@/constants/icons';
import { formatMoney } from '@/utils/money';
import { hasPermission, type Resource } from '@/utils/permissions';
import type { LucideIcon } from 'lucide-react';

interface Hit {
  id: string;
  label: string;
  detail: string;
  to: string;
  kind: string;
  icon: LucideIcon;
}

const SIZE = 5;

/** Searches real records through the existing list endpoints (no cross-entity search API yet, G-02). */
async function searchRecords(q: string, can: (r: Resource) => boolean, signal: AbortSignal): Promise<Hit[]> {
  const query = { search: q, page: 1, pageSize: SIZE };
  const tasks: Promise<Hit[]>[] = [];
  if (can('customers'))
    tasks.push(unwrapPage(api.GET('/api/v1/customers', { params: { query }, signal })).then((p) => p.items.map((c) => ({ id: c.id, label: c.displayName, detail: c.companyName ?? c.email ?? 'Customer', to: `/customers/${c.id}`, kind: 'Customers', icon: CustomersIcon }))));
  if (can('vendors'))
    tasks.push(unwrapPage(api.GET('/api/v1/vendors', { params: { query }, signal })).then((p) => p.items.map((v) => ({ id: v.id, label: v.displayName, detail: v.companyName ?? v.email ?? 'Vendor', to: `/vendors/${v.id}`, kind: 'Vendors', icon: VendorsIcon }))));
  if (can('items'))
    tasks.push(unwrapPage(api.GET('/api/v1/items', { params: { query }, signal })).then((p) => p.items.map((i) => ({ id: i.id, label: i.name, detail: i.sku ?? i.itemType, to: `/inventory/items/${i.id}`, kind: 'Items', icon: ItemsIcon }))));
  if (can('sales')) {
    tasks.push(unwrapPage(api.GET('/api/v1/invoices', { params: { query }, signal })).then((p) => p.items.map((i) => ({ id: i.id, label: i.invoiceNumber, detail: `${i.customer.displayName} · ${formatMoney(i.total)}`, to: `/sales/invoices/${i.id}`, kind: 'Invoices', icon: DocumentIcon }))));
    tasks.push(unwrapPage(api.GET('/api/v1/estimates', { params: { query }, signal })).then((p) => p.items.map((e) => ({ id: e.id, label: e.estimateNumber, detail: `${e.customer.displayName} · ${formatMoney(e.total)}`, to: `/sales/estimates/${e.id}`, kind: 'Estimates', icon: DocumentIcon }))));
  }
  if (can('purchases'))
    tasks.push(unwrapPage(api.GET('/api/v1/bills', { params: { query }, signal })).then((p) => p.items.map((b) => ({ id: b.id, label: b.billNumber, detail: `${b.vendor.displayName} · ${formatMoney(b.total)}`, to: `/purchases/bills/${b.id}`, kind: 'Bills', icon: DocumentIcon }))));
  if (can('expenses'))
    tasks.push(unwrapPage(api.GET('/api/v1/expenses', { params: { query }, signal })).then((p) => p.items.map((e) => ({ id: e.id, label: e.expenseNumber, detail: formatMoney(e.total), to: `/expenses/${e.id}`, kind: 'Expenses', icon: ExpensesIcon }))));
  const settled = await Promise.allSettled(tasks);
  return settled.flatMap((s) => (s.status === 'fulfilled' ? s.value : []));
}

/** Global search (Ctrl/Cmd + K): pages and real records, filtered by the user's permissions. */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { me } = useSession();
  const navigate = useNavigate();
  const [term, setTerm] = useState('');
  const q = useDebouncedValue(term.trim(), 250);
  const canView = (r: Resource) => hasPermission(me.permissions, r, 'view');

  const pages = useMemo(() => allDestinations().filter((d) => !d.permission || hasPermission(me.permissions, d.permission[0], d.permission[1])), [me.permissions]);

  const records = useQuery({
    queryKey: ['global-search', q],
    queryFn: ({ signal }) => searchRecords(q, canView, signal),
    enabled: open && q.length >= 2,
    staleTime: 30_000,
  });

  // Clear the search whenever the palette closes, however it was closed.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) setTerm('');
  }

  const go = (to: string) => {
    onOpenChange(false);
    void navigate(to);
  };

  const groups = new Map<string, Hit[]>();
  for (const h of records.data ?? []) groups.set(h.kind, [...(groups.get(h.kind) ?? []), h]);
  const status = q.length < 2 ? '' : records.isFetching ? 'Searching…' : `${String(records.data?.length ?? 0)} records found`;

  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-(--z-overlay) bg-overlay" />
        <D.Content aria-describedby={undefined} className="fixed top-[12vh] left-1/2 z-(--z-overlay) w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-lg border border-border bg-surface-elevated shadow-popover">
          <D.Title className="sr-only">Search CORREM BOOKS</D.Title>
          <Command shouldFilter={false} label="Search pages and records" className="flex flex-col">
            <div className="flex items-center gap-2 border-b border-border px-4">
              <SearchIcon className="size-4 text-muted-foreground" aria-hidden="true" />
              <Command.Input
                value={term}
                onValueChange={setTerm}
                placeholder="Search customers, invoices, bills, items, pages…"
                className="h-12 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
            </div>
            <p className="sr-only" aria-live="polite">{status}</p>
            <Command.List className="max-h-[60vh] overflow-y-auto p-2">
              {q.length >= 2 && !records.isFetching && (records.data?.length ?? 0) === 0 && pages.every((p) => !p.label.toLowerCase().includes(q.toLowerCase())) && (
                <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">No pages or records match “{q}”.</Command.Empty>
              )}
              <Command.Group heading="Pages" className="text-xs [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground">
                {pages
                  .filter((p) => !term || `${p.parent ?? ''} ${p.label}`.toLowerCase().includes(term.toLowerCase()))
                  .slice(0, term ? 8 : 6)
                  .map((p) => (
                    <Command.Item key={p.to} value={`page:${p.to}`} onSelect={() => { go(p.to); }} className="flex cursor-pointer items-center justify-between rounded-md px-2 py-2 text-sm text-foreground data-[selected=true]:bg-surface-hover">
                      <span>{p.parent ? `${p.parent} › ${p.label}` : p.label}</span>
                      <span className="text-xs text-muted-foreground">{p.unavailable ? 'Not available yet' : p.group}</span>
                    </Command.Item>
                  ))}
              </Command.Group>
              {[...groups.entries()].map(([kind, hits]) => (
                <Command.Group key={kind} heading={kind} className="mt-1 text-xs [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground">
                  {hits.map((h) => (
                    <Command.Item key={`${kind}:${h.id}`} value={`${kind}:${h.id}`} onSelect={() => { go(h.to); }} className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-sm text-foreground data-[selected=true]:bg-surface-hover">
                      <h.icon className="size-4 text-muted-foreground" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate font-medium">{h.label}</span>
                      <span className="truncate text-xs text-muted-foreground">{h.detail}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              ))}
            </Command.List>
          </Command>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
