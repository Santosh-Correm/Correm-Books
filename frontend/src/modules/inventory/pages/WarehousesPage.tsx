import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { ALL_WAREHOUSES_KEY, useAllWarehouses } from '@/components/common/warehouses';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { useGstStates } from '@/components/forms/entity-selects';
import { FormField } from '@/components/forms/form-field';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input, NativeSelect } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { AddIcon, DeleteIcon, EditIcon, ItemsIcon, MoreIcon } from '@/constants/icons';
import { stockKeys, warehouseApi, type Warehouse } from '../stock-api';

interface Values {
  name: string;
  code: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  stateCode: string;
  postalCode: string;
  phone: string;
  email: string;
}
type Problems = Partial<Record<keyof Values, string>>;

const empty: Values = { name: '', code: '', addressLine1: '', addressLine2: '', city: '', stateCode: '', postalCode: '', phone: '', email: '' };
const toValues = (w: Warehouse): Values => ({
  name: w.name, code: w.code ?? '', addressLine1: w.addressLine1 ?? '', addressLine2: w.addressLine2 ?? '', city: w.city ?? '', stateCode: w.stateCode ?? '', postalCode: w.postalCode ?? '', phone: w.phone ?? '', email: w.email ?? '',
});
const nul = (v: string) => (v.trim() === '' ? null : v.trim());

/** The backend's rules (warehouse schema), checked before saving. */
function check(v: Values): Problems {
  const p: Problems = {};
  if (!v.name.trim()) p.name = 'Enter the warehouse name';
  else if (v.name.trim().length > 100) p.name = 'At most 100 characters';
  if (v.code.trim().length > 20) p.code = 'At most 20 characters';
  if (v.addressLine1.trim().length > 200) p.addressLine1 = 'At most 200 characters';
  if (v.addressLine2.trim().length > 200) p.addressLine2 = 'At most 200 characters';
  if (v.city.trim().length > 100) p.city = 'At most 100 characters';
  if (v.postalCode.trim() && !/^[0-9]{6}$/.test(v.postalCode.trim())) p.postalCode = 'Use a six-digit PIN code';
  if (v.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) p.email = 'Enter a valid email address';
  return p;
}

/** Warehouses (locations) that hold stock: one active primary always exists; documents without a warehouse use it. */
export default function WarehousesPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const list = useAllWarehouses();
  const states = useGstStates();
  const [editing, setEditing] = useState<Warehouse | 'new' | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'primary' | 'status' | 'delete'; w: Warehouse } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ALL_WAREHOUSES_KEY });
    void qc.invalidateQueries({ queryKey: stockKeys.all });
  };
  const act = useMutation({
    mutationFn: async ({ kind, w }: { kind: 'primary' | 'status' | 'delete'; w: Warehouse }) => {
      if (kind === 'primary') return warehouseApi.makePrimary(w.id, w.version).then(() => `${w.name} is now the primary warehouse`);
      if (kind === 'status') return warehouseApi.setStatus(w.id, w.version, w.status === 'active' ? 'inactive' : 'active').then(() => (w.status === 'active' ? `${w.name} marked inactive` : `${w.name} marked active`));
      return warehouseApi.remove(w.id).then(() => `${w.name} deleted`);
    },
    onSuccess: (message) => { setConfirm(null); setProblem(null); refresh(); notify.success(message); },
    onError: (e) => { setConfirm(null); setProblem(asApiError(e).message); refresh(); },
  });

  const canCreate = can('items', 'create');
  const canEdit = can('items', 'edit');
  const canDelete = can('items', 'delete');
  const stateName = (code: string | null) => (code ? (states.data?.find((s) => s.code === code)?.name ?? code) : null);
  const newButton = canCreate && <Button icon={<AddIcon />} onClick={() => { setEditing('new'); }}>New warehouse</Button>;
  const rows = list.data ?? [];

  return (
    <PageContainer>
      <PageHeader
        title="Warehouses"
        description="Locations where you keep stock. Each item’s stock is tracked per warehouse; sales and purchase documents without a warehouse use the primary one."
        breadcrumbs={[{ label: 'Stock & Warehouses', to: '/inventory/stock' }, { label: 'Warehouses' }]}
        actions={newButton}
      />
      {problem && <InlineAlert tone="warning" className="mb-6" title="That did not work">{problem}</InlineAlert>}
      {list.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <Card><EmptyState icon={<ItemsIcon />} title="No warehouses yet" description="The primary warehouse is created from your organisation’s address the first time stock is recorded." action={newButton} /></Card>
      ) : (
        <Card>
          <Table caption="Warehouses">
            <THead>
              <TR>
                <TH>Name</TH>
                <TH>Code</TH>
                <TH>Address</TH>
                <TH>Contact</TH>
                <TH>Status</TH>
                <TH className="w-12"><span className="sr-only">Actions</span></TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((w) => {
                const address = [w.addressLine1, w.addressLine2, [w.city, w.postalCode].filter(Boolean).join(' '), stateName(w.stateCode)].filter(Boolean).join(', ');
                return (
                  <TR key={w.id} className={w.status === 'inactive' ? 'text-muted-foreground' : undefined}>
                    <TD>
                      <span className="font-medium text-foreground">{w.name}</span>
                      {w.isPrimary && <Badge tone="accent" className="ml-2">Primary</Badge>}
                    </TD>
                    <TD className="font-mono text-xs">{w.code ?? ''}</TD>
                    <TD className="max-w-80 text-sm">{address || <span className="text-muted-foreground">—</span>}</TD>
                    <TD className="text-sm">{[w.phone, w.email].filter(Boolean).join(' · ') || <span className="text-muted-foreground">—</span>}</TD>
                    <TD><StatusBadge status={w.status} /></TD>
                    <TD>
                      {(canEdit || canDelete) && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" aria-label={`Actions for ${w.name}`}>
                              <MoreIcon aria-hidden="true" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent>
                            <DropdownMenuLabel>{w.name}</DropdownMenuLabel>
                            {canEdit && <DropdownMenuItem onSelect={() => { setEditing(w); }}><EditIcon aria-hidden="true" /> Edit</DropdownMenuItem>}
                            {canEdit && !w.isPrimary && w.status === 'active' && <DropdownMenuItem onSelect={() => { setConfirm({ kind: 'primary', w }); }}>Make primary</DropdownMenuItem>}
                            {canEdit && !w.isPrimary && <DropdownMenuItem onSelect={() => { setConfirm({ kind: 'status', w }); }}>{w.status === 'active' ? 'Mark as inactive' : 'Mark as active'}</DropdownMenuItem>}
                            {canDelete && !w.isPrimary && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem destructive onSelect={() => { setConfirm({ kind: 'delete', w }); }}>
                                  <DeleteIcon aria-hidden="true" /> Delete
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </Card>
      )}
      <p className="mt-4 text-xs text-muted-foreground">
        See what each warehouse holds in the <Link to="/inventory/reports/inventory-summary" className="text-accent hover:underline">inventory summary</Link>. A warehouse that holds stock or has goods in transit cannot be made inactive; one that was ever used cannot be deleted.
      </p>

      {editing !== null && <WarehouseDialog existing={editing === 'new' ? undefined : editing} states={states.data ?? []} onClose={() => { setEditing(null); }} onSaved={() => { setEditing(null); setProblem(null); refresh(); }} />}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title={
          confirm?.kind === 'primary' ? `Make ${confirm.w.name} the primary warehouse?` : confirm?.kind === 'delete' ? `Delete ${confirm.w.name}?` : confirm ? `Mark ${confirm.w.name} as ${confirm.w.status === 'active' ? 'inactive' : 'active'}?` : ''
        }
        description={
          confirm?.kind === 'primary'
            ? 'Documents saved without a warehouse will move stock from or into this warehouse when they are approved. Documents already approved keep their warehouse.'
            : confirm?.kind === 'delete'
              ? 'Only a warehouse that was never used can be deleted. This cannot be undone.'
              : confirm?.w.status === 'active'
                ? 'An inactive warehouse cannot be chosen on new documents, adjustments or transfers. It must hold no stock.'
                : 'The warehouse can be chosen again.'
        }
        confirmLabel={confirm?.kind === 'primary' ? 'Make primary' : confirm?.kind === 'delete' ? 'Delete' : 'Confirm'}
        tone={confirm?.kind === 'delete' ? 'danger' : 'primary'}
        pending={act.isPending}
        onConfirm={() => { if (confirm) act.mutate(confirm); }}
      />
    </PageContainer>
  );
}

function WarehouseDialog({ existing, states, onClose, onSaved }: { existing: Warehouse | undefined; states: { code: string; name: string }[]; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState<Values>(existing ? toValues(existing) : empty);
  const [problems, setProblems] = useState<Problems>({});
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof Values) => (value: string) => { setV((x) => ({ ...x, [k]: value })); setProblems((p) => ({ ...p, [k]: undefined })); };
  const save = useMutation({
    mutationFn: () => {
      const body = { name: v.name.trim(), code: nul(v.code), addressLine1: nul(v.addressLine1), addressLine2: nul(v.addressLine2), city: nul(v.city), stateCode: nul(v.stateCode), postalCode: nul(v.postalCode), phone: nul(v.phone), email: nul(v.email) };
      return existing ? warehouseApi.update(existing.id, { ...body, version: existing.version }) : warehouseApi.create(body);
    },
    onSuccess: (w) => { notify.success(existing ? 'Warehouse updated' : 'Warehouse created', w.name); onSaved(); },
    onError: (e) => {
      const err = asApiError(e);
      if (err.code === 'CONFLICT' || err.status === 409) setProblems((p) => ({ ...p, name: err.message }));
      setError(err.code === 'CONCURRENT_UPDATE' ? 'Someone else changed this warehouse. Close the dialog and try again.' : err.message);
    },
  });
  const submit = () => {
    const p = check(v);
    setProblems(p);
    if (Object.keys(p).length > 0) { setError('Some details need attention. They are marked below.'); return; }
    setError(null);
    save.mutate();
  };
  const field = (k: keyof Values, label: string, opts: { required?: boolean; hint?: string; className?: string; inputMode?: 'numeric' | 'tel' | 'email'; maxLength?: number } = {}) => (
    <FormField label={label} required={opts.required} error={problems[k]} hint={opts.hint} className={opts.className}>
      {(fp) => <Input {...fp} value={v[k]} maxLength={opts.maxLength} inputMode={opts.inputMode} autoComplete="off" onChange={(e) => { set(k)(e.target.value); }} />}
    </FormField>
  );
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !save.isPending) onClose(); }}>
      <DialogContent
        title={existing ? `Edit ${existing.name}` : 'New warehouse'}
        description="Name and address of the location. The state is used on transfer documents."
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
            <Button onClick={submit} loading={save.isPending}>{existing ? 'Save changes' : 'Create warehouse'}</Button>
          </>
        }
      >
        <form onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate className="space-y-4">
          {error && <InlineAlert tone="danger" title="Not saved">{error}</InlineAlert>}
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            {field('name', 'Name', { required: true, maxLength: 100 })}
            {field('code', 'Code', { hint: 'Short code, e.g. PUN.', maxLength: 20 })}
            {field('addressLine1', 'Address line 1', { className: 'sm:col-span-2', maxLength: 200 })}
            {field('addressLine2', 'Address line 2', { className: 'sm:col-span-2', maxLength: 200 })}
            {field('city', 'City', { maxLength: 100 })}
            <FormField label="State" error={problems.stateCode}>
              {(fp) => (
                <NativeSelect {...fp} value={v.stateCode} onChange={(e) => { set('stateCode')(e.target.value); }}>
                  <option value="">Not set</option>
                  {states.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
                </NativeSelect>
              )}
            </FormField>
            {field('postalCode', 'PIN code', { inputMode: 'numeric', maxLength: 6 })}
            {field('phone', 'Phone', { inputMode: 'tel', maxLength: 20 })}
            {field('email', 'Email', { inputMode: 'email', className: 'sm:col-span-2', maxLength: 254 })}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
