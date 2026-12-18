import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, unwrap, unwrapPage } from '@/api/client';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { VendorSelect } from '@/components/forms/entity-selects';
import { FormActions, FormField } from '@/components/forms/form-field';
import { SearchableSelect } from '@/components/forms/searchable-select';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { AFTER_SAVE, UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { formatDate, todayIso } from '@/utils/dates';
import { dec, formatMoney, formatPercent, formatQuantity } from '@/utils/money';
import { quantitiesOf, quantityProblems, RETURNABLE_BILL_STATUSES, returnLinesBody, storedStatus, trimQuantity, type PurchaseReturn, type Quantities } from '../returns/return-model';

const BASE = '/purchases/returns';

/** New / edit a purchase return: vendor → approved bill → quantity returned per bill line. */
export default function PurchaseReturnFormPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const existing = useQuery({
    queryKey: ['purchase_return', id, 'form'],
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/purchase-returns/{id}', { params: { path: { id: id ?? '' } }, signal })),
    enabled: !!id,
    gcTime: 0,
  });
  if (id && existing.isPending) return <PageLoader />;
  if (id && existing.error) return <PageContainer><ErrorState error={existing.error} onRetry={() => void existing.refetch()} /></PageContainer>;
  if (existing.data && storedStatus(existing.data) !== 'draft') {
    const r = existing.data;
    return (
      <PageContainer width="form">
        <PageHeader title={`Edit ${r.purchaseReturnNumber}`} breadcrumbs={[{ label: 'Purchase returns', to: BASE }, { label: r.purchaseReturnNumber, to: `${BASE}/${r.id}` }]} />
        <InlineAlert tone="warning" title="This return can no longer be edited">
          Only draft returns can be changed. Its status is “{r.status}”: use the actions on the return instead (for example void it and record a new one).
        </InlineAlert>
      </PageContainer>
    );
  }
  return <ReturnForm existing={existing.data} presetBillId={params.get('billId') ?? ''} presetVendorId={params.get('vendorId') ?? ''} />;
}

interface Problems {
  vendor?: string;
  bill?: string;
  returnDate?: string;
  reason?: string;
  notes?: string;
  lines?: string;
}

function ReturnForm({ existing, presetBillId, presetVendorId }: { existing: PurchaseReturn | undefined; presetBillId: string; presetVendorId: string }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useSession();
  const canMarkReturned = can('purchases', 'approve');
  const [vendorId, setVendorId] = useState(existing?.vendor.id ?? presetVendorId);
  const [vendorLabel, setVendorLabel] = useState<string | undefined>(existing?.vendor.displayName);
  const [billId, setBillId] = useState(existing?.bill.id ?? presetBillId);
  const [billLabel, setBillLabel] = useState<string | undefined>(existing?.bill.billNumber);
  const [returnDate, setReturnDate] = useState(existing?.returnDate ?? todayIso());
  const [reason, setReason] = useState(existing?.reason ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [quantities, setQuantities] = useState<Quantities>(existing ? quantitiesOf(existing) : {});
  const [problems, setProblems] = useState<Problems>({});
  const [lineProblems, setLineProblems] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [done, setDone] = useState(false);

  const returnable = useQuery({
    queryKey: ['purchase_return', 'returnable', billId, existing?.id ?? null],
    queryFn: ({ signal }) =>
      unwrap(api.GET('/api/v1/bills/{id}/returnable-quantities', { params: { path: { id: billId }, query: existing ? { excludePurchaseReturnId: existing.id } : {} }, signal })),
    enabled: !!billId,
  });
  const bill = returnable.data;
  // A bill chosen up front (?billId=… from the bill's "Return goods") brings its vendor and number.
  const vendor = vendorId || bill?.vendor.id || '';
  const vendorName = vendorLabel ?? (bill && bill.vendor.id === vendor ? bill.vendor.displayName : undefined);
  const billName = billLabel ?? bill?.billNumber;

  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setDirty(true); };
  const setQuantity = (lineId: string, value: string) => {
    setQuantities((q) => ({ ...q, [lineId]: value }));
    setLineProblems((p) => { const { [lineId]: _gone, ...rest } = p; return rest; });
    setDirty(true);
  };

  const check = (): boolean => {
    const p: Problems = {};
    if (!vendor) p.vendor = 'Choose the vendor';
    if (!billId) p.bill = 'Choose the bill the goods were bought on';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(returnDate)) p.returnDate = 'Enter the return date';
    else if (bill && returnDate < bill.billDate) p.returnDate = `Cannot be before the bill date (${formatDate(bill.billDate)})`;
    if (reason.trim().length > 500) p.reason = 'At most 500 characters';
    if (notes.trim().length > 2000) p.notes = 'At most 2000 characters';
    const lp = bill ? quantityProblems(bill.lines, quantities) : {};
    if (bill && Object.keys(lp).length === 0 && returnLinesBody(bill.lines, quantities).length === 0) p.lines = 'Enter the quantity returned on at least one line.';
    setProblems(p);
    setLineProblems(lp);
    return Object.keys(p).length === 0 && Object.keys(lp).length === 0 && !!bill;
  };

  const save = useMutation({
    mutationFn: async ({ markReturned }: { markReturned: boolean }) => {
      if (!bill) throw new Error('Choose the bill first.');
      const body = { returnDate, reason: reason.trim() || null, notes: notes.trim() || null, lines: returnLinesBody(bill.lines, quantities) };
      const saved = existing
        ? await unwrap(api.PUT('/api/v1/purchase-returns/{id}', { params: { path: { id: existing.id } }, body: { ...body, version: existing.version } }))
        : await unwrap(api.POST('/api/v1/purchase-returns', { body: { ...body, billId } }));
      if (!markReturned) return { saved, followUp: null };
      try {
        await unwrap(api.POST('/api/v1/purchase-returns/{id}/mark-returned', { params: { path: { id: saved.id } }, body: { version: saved.version } }));
        return { saved, followUp: 'ok' as const };
      } catch (err) {
        return { saved, followUp: asApiError(err).message };
      }
    },
    onSuccess: ({ saved, followUp }) => {
      setDone(true);
      void qc.invalidateQueries({ queryKey: ['purchase_return'] });
      void qc.invalidateQueries({ queryKey: ['bill'] });
      if (followUp && followUp !== 'ok') notify.error(new Error(followUp), 'Purchase return saved as draft, but it could not be marked as returned');
      else if (followUp === 'ok') notify.success('Purchase return saved · marked as returned', saved.purchaseReturnNumber);
      else notify.success(existing ? 'Purchase return updated' : 'Purchase return saved', saved.purchaseReturnNumber);
      void navigate(`${BASE}/${saved.id}`, { state: AFTER_SAVE });
    },
    onError: (err) => {
      const e = asApiError(err);
      // Quantities may have changed under us (another return on the same bill): show the current ones.
      void returnable.refetch();
      setFormError(e.code === 'CONCURRENT_UPDATE' ? 'Someone else changed this return while you were editing. Reload it to see their changes.' : e.message);
    },
  });

  const submit = (markReturned: boolean) => {
    if (!check()) {
      setFormError('Some details need attention. They are marked below.');
      return;
    }
    setFormError(null);
    save.mutate({ markReturned });
  };

  const fillAll = () => {
    if (!bill) return;
    setQuantities(Object.fromEntries(bill.lines.map((l) => [l.billLineId, dec(l.returnable).gt(0) ? trimQuantity(l.returnable) : ''])));
    setLineProblems({});
    setDirty(true);
  };

  const title = existing ? `Edit ${existing.purchaseReturnNumber}` : 'New purchase return';
  const nothingLeft = !!bill && bill.lines.every((l) => dec(l.returnable).isZero());
  return (
    <PageContainer width="narrow">
      <PageHeader
        title={title}
        description="Record goods sent back to the vendor against an approved bill. A return posts nothing; create a vendor credit from it to claim the amount."
        breadcrumbs={[{ label: 'Purchase returns', to: BASE }, ...(existing ? [{ label: existing.purchaseReturnNumber, to: `${BASE}/${existing.id}` }] : []), { label: existing ? 'Edit' : 'New' }]}
      />
      <UnsavedChangesGuard when={dirty && !done} />
      <form onSubmit={(e) => { e.preventDefault(); submit(false); }} noValidate className="space-y-6">
        {formError && <InlineAlert tone="danger" title="Not saved">{formError}</InlineAlert>}
        <Card>
          <CardBody className="grid gap-x-6 gap-y-4 pt-6 md:grid-cols-2">
            <FormField label="Vendor" required error={problems.vendor} hint={existing ? 'A saved return stays with its bill; delete the draft to return against another bill.' : undefined}>
              {(fp) => (
                <VendorSelect
                  {...fp}
                  value={vendor || null}
                  selectedLabel={vendorName}
                  disabled={!!existing}
                  onChange={(v, o) => {
                    change(setVendorId)(v ?? '');
                    setVendorLabel(o?.label);
                    setBillId('');
                    setBillLabel(undefined);
                    setQuantities({});
                    setLineProblems({});
                  }}
                />
              )}
            </FormField>
            <FormField label="Bill" required error={problems.bill} hint={existing ? undefined : 'Approved bills of this vendor (open, partially paid or paid).'}>
              {(fp) => (
                <SearchableSelect
                  {...fp}
                  value={billId || null}
                  selectedLabel={billName}
                  disabled={!!existing || !vendor}
                  placeholder={vendor ? 'Select a bill' : 'Choose the vendor first'}
                  queryKey={['purchase_return', 'bills', vendor]}
                  load={async (search, signal) => {
                    const r = await unwrapPage(api.GET('/api/v1/bills', { params: { query: { vendorId: vendor, search: search || undefined, pageSize: 50 } }, signal }));
                    return r.items.filter((b) => RETURNABLE_BILL_STATUSES.includes(b.status)).map((b) => ({ value: b.id, label: b.billNumber, detail: `${formatDate(b.billDate)} · ${formatMoney(b.total)}` }));
                  }}
                  onChange={(v, o) => {
                    change(setBillId)(v ?? '');
                    setBillLabel(o?.label);
                    setQuantities({});
                    setLineProblems({});
                  }}
                />
              )}
            </FormField>
            <FormField label="Return date" required error={problems.returnDate}>
              {(fp) => <Input {...fp} type="date" value={returnDate} min={bill?.billDate} onChange={(e) => { change(setReturnDate)(e.target.value); }} />}
            </FormField>
            <FormField label="Reason" error={problems.reason} hint="Printed on the return and carried to the vendor credit.">
              {(fp) => <Input {...fp} value={reason} maxLength={500} placeholder="For example: damaged in transit" onChange={(e) => { change(setReason)(e.target.value); }} />}
            </FormField>
          </CardBody>
        </Card>

        <section aria-labelledby="return-lines-heading">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="return-lines-heading" className="text-base font-semibold text-foreground">Goods returned</h2>
              <p className="text-xs text-muted-foreground">Enter the quantity sent back on each line. Rates, discounts and tax come from the bill.</p>
            </div>
            {bill && !nothingLeft && bill.returnable && <Button type="button" variant="ghost" size="sm" onClick={fillAll}>Return everything left</Button>}
          </div>
          {problems.lines && <InlineAlert tone="danger" className="mb-3">{problems.lines}</InlineAlert>}
          {!billId ? (
            <Card><CardBody className="pt-5"><p className="text-sm text-muted-foreground">Choose the vendor and the bill to see what can be returned.</p></CardBody></Card>
          ) : returnable.isPending ? (
            <Skeleton className="h-32 w-full" />
          ) : returnable.error ? (
            <ErrorState error={returnable.error} onRetry={() => void returnable.refetch()} />
          ) : bill && !bill.returnable ? (
            <InlineAlert tone="warning" title={`Bill ${bill.billNumber} cannot take returns`}>
              Its status is <StatusBadge status={bill.billStatus} />. Goods can be returned only against an approved bill that is not void.
            </InlineAlert>
          ) : bill ? (
            <Card>
              {nothingLeft && <InlineAlert tone="info" className="m-4">Everything on bill {bill.billNumber} is already on purchase returns (drafts included). Void or delete one of them to return more.</InlineAlert>}
              <Table caption={`Lines of bill ${bill.billNumber}`}>
                <THead>
                  <TR>
                    <TH>#</TH>
                    <TH>Item</TH>
                    <TH numeric>Rate</TH>
                    <TH numeric>Billed</TH>
                    <TH numeric>Already returned</TH>
                    <TH numeric>Returnable</TH>
                    <TH className="w-36">Return quantity</TH>
                  </TR>
                </THead>
                <TBody>
                  {bill.lines.map((l) => {
                    const err = lineProblems[l.billLineId];
                    const errId = `return-qty-${String(l.lineNumber)}-error`;
                    const none = dec(l.returnable).isZero();
                    return (
                      <TR key={l.billLineId}>
                        <TD className="text-muted-foreground">{l.lineNumber}</TD>
                        <TD>
                          <span className="block text-foreground">{l.description}</span>
                          <span className="block text-xs text-muted-foreground">
                            {[l.hsnSac ? `HSN/SAC ${l.hsnSac}` : null, l.taxRatePercent ? `GST ${formatPercent(l.taxRatePercent)}` : null, l.discountValue ? `Discount ${l.discountType === 'percent' ? formatPercent(l.discountValue) : formatMoney(l.discountValue)}` : null].filter(Boolean).join(' · ')}
                          </span>
                        </TD>
                        <TD numeric><Money value={l.rate} /></TD>
                        <TD numeric>{formatQuantity(l.billed)} {l.unit ?? ''}</TD>
                        <TD numeric>{formatQuantity(l.returned)}</TD>
                        <TD numeric className="font-medium">{formatQuantity(l.returnable)}</TD>
                        <TD>
                          <Input
                            aria-label={`Line ${String(l.lineNumber)} return quantity`}
                            inputMode="decimal"
                            autoComplete="off"
                            value={quantities[l.billLineId] ?? ''}
                            placeholder={none ? '—' : '0'}
                            disabled={none && !quantities[l.billLineId]}
                            aria-invalid={err ? true : undefined}
                            aria-describedby={err ? errId : undefined}
                            onChange={(e) => { setQuantity(l.billLineId, e.target.value); }}
                          />
                          {err && <p id={errId} className="mt-1 text-xs font-medium text-danger">{err}</p>}
                        </TD>
                      </TR>
                    );
                  })}
                </TBody>
              </Table>
              <CardBody className="border-t border-border pt-4">
                <p className="text-xs text-muted-foreground">
                  Bill {bill.billNumber} of {formatDate(bill.billDate)} · {bill.supplyType === 'intra_state' ? 'intra-state (CGST + SGST)' : 'inter-state (IGST)'}
                  {bill.taxInclusive ? ' · rates include GST' : ''}
                  {bill.reverseCharge ? ' · reverse charge' : ''}. The return’s amounts are worked out on the server when you save.
                </p>
              </CardBody>
            </Card>
          ) : null}
        </section>

        <Card>
          <CardHeader title="Notes" />
          <CardBody>
            <FormField label="Notes" error={problems.notes} hint="For your records (courier, docket number …).">
              {(fp) => <Textarea {...fp} value={notes} rows={3} maxLength={2000} onChange={(e) => { change(setNotes)(e.target.value); }} />}
            </FormField>
          </CardBody>
        </Card>

        <FormActions>
          <Button type="submit" variant={canMarkReturned ? 'secondary' : 'primary'} loading={save.isPending && !save.variables.markReturned} disabled={save.isPending}>
            {existing ? 'Save changes' : 'Save as draft'}
          </Button>
          {canMarkReturned && (
            <Button type="button" variant="primary" loading={save.isPending && save.variables.markReturned} disabled={save.isPending} onClick={() => { submit(true); }}>
              Save and mark as returned
            </Button>
          )}
          <Button variant="outline" asChild>
            <Link to={existing ? `${BASE}/${existing.id}` : BASE}>Cancel</Link>
          </Button>
        </FormActions>
      </form>
    </PageContainer>
  );
}
