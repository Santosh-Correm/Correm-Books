import { useQuery } from '@tanstack/react-query';
import { api, unwrap, unwrapPage } from '@/api/client';
import type { components } from '@/api/schema';
import { useSession } from '@/app/providers/session';
import { FormField } from '@/components/forms/form-field';
import { NativeSelect } from '@/components/ui/input';
import { JournalEntries } from './journal-entries';

type Warehouse = components['schemas']['Warehouse'];

/** Query key of every warehouse (active and inactive); invalidate it after any warehouse change. */
export const ALL_WAREHOUSES_KEY = ['stock', 'warehouses', 'all'] as const;

/**
 * Every warehouse of the organisation, primary first (needs items:view). The
 * backend creates the primary warehouse when none exists yet.
 */
export function useAllWarehouses() {
  const { can } = useSession();
  return useQuery({
    queryKey: ALL_WAREHOUSES_KEY,
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/warehouses', { params: { query: {} }, signal })),
    enabled: can('items', 'view'),
    staleTime: 60_000,
  });
}

/** Active warehouses only (what new stock can move from or to). */
export function useActiveWarehouses() {
  const all = useAllWarehouses();
  return { ...all, data: all.data?.filter((w) => w.status === 'active') };
}

export const warehouseLabel = (w: Pick<Warehouse, 'name' | 'isPrimary' | 'status'>) => `${w.name}${w.isPrimary ? ' (primary)' : ''}${w.status === 'inactive' ? ' (inactive)' : ''}`;

/**
 * Warehouse of a sales or purchase document (invoice, credit note, bill, vendor
 * credit). Shown only when the organisation has more than one active warehouse
 * (or the document already names one); empty means the primary warehouse,
 * written to the document when it is approved. Only items that track inventory
 * move stock.
 */
export function DocWarehouseField({ label, hint, value, onChange, error, disabled }: { label: string; hint: string; value: string; onChange: (v: string) => void; error?: string | undefined; disabled?: boolean }) {
  const all = useAllWarehouses();
  const list = all.data ?? [];
  const active = list.filter((w) => w.status === 'active');
  if (active.length <= 1 && !value) return null;
  const primary = active.find((w) => w.isPrimary);
  const current = value ? list.find((w) => w.id === value) : undefined;
  return (
    <FormField label={label} error={error} hint={hint}>
      {(fp) => (
        <NativeSelect {...fp} value={value} disabled={disabled} onChange={(e) => { onChange(e.target.value); }}>
          <option value="">{primary ? `Primary warehouse (${primary.name})` : 'Primary warehouse'}</option>
          {active.filter((w) => !w.isPrimary).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          {current && current.status !== 'active' && <option value={current.id}>{warehouseLabel(current)}</option>}
          {value && !current && all.isSuccess && <option value={value}>Unknown warehouse</option>}
        </NativeSelect>
      )}
    </FormField>
  );
}

/** "Warehouse" row of a document summary, when the document moved stock (or names a warehouse). */
export function WarehouseFact({ warehouseId }: { warehouseId: string }) {
  const all = useAllWarehouses();
  const w = all.data?.find((x) => x.id === warehouseId);
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">Warehouse</dt>
      <dd className="text-right text-foreground">{w ? warehouseLabel(w) : all.isPending ? '…' : 'Not available to your role'}</dd>
    </div>
  );
}

/**
 * The stock journal of a document (cost of goods sold, inventory received …),
 * posted separately from the document's own journal. Renders nothing when the
 * document moved no tracked stock.
 */
export function StockJournalEntries({ sourceType, sourceId }: { sourceType: string; sourceId: string }) {
  const { can } = useSession();
  const allowed = can('accounting', 'view');
  const q = useQuery({
    queryKey: ['journals', 'source', sourceType, sourceId],
    queryFn: ({ signal }) => unwrapPage(api.GET('/api/v1/journals', { params: { query: { sourceType, sourceId, pageSize: 50 } }, signal })),
    enabled: allowed,
  });
  if (!allowed || !q.data || q.data.items.length === 0) return null;
  return (
    <section aria-labelledby={`stock-journal-${sourceId}`} className="mt-8 space-y-3">
      <div>
        <h2 id={`stock-journal-${sourceId}`} className="text-base font-semibold text-foreground">Stock postings</h2>
        <p className="text-xs text-muted-foreground">Inventory and cost of goods moved by this document, valued first-in first-out. They are re-posted when a backdated change alters the cost.</p>
      </div>
      <JournalEntries sourceType={sourceType} sourceId={sourceId} />
    </section>
  );
}
