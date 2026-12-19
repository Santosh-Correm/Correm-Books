import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { AccountSelect, TaxRateSelect } from '@/components/forms/entity-selects';
import { FormActions, FormField, FormSection } from '@/components/forms/form-field';
import { applyServerErrors } from '@/components/forms/server-errors';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RefreshIcon } from '@/constants/icons';
import { AFTER_SAVE, UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { accountName, codeLabel, itemApi, itemKeys, useAccountsById, type Item } from '../api';
import { emptyItemForm, formToBody, itemFormSchema, itemToForm, RULE_FIELDS, type ItemFormValues } from '../components/item-form-model';
import { PurchaseAccountSelect } from '../components/purchase-account-select';

const UNITS = ['pcs', 'nos', 'box', 'kg', 'g', 'ltr', 'ml', 'm', 'cm', 'sq ft', 'dozen', 'pair', 'set', 'hrs', 'days', 'months'];

/** Create or edit an item (Zoho's item form: type, name, unit, HSN/SAC, GST rate, sales and purchase information). */
export default function ItemFormPage() {
  const { id } = useParams();
  const existing = useQuery({ queryKey: itemKeys.one(id ?? ''), queryFn: ({ signal }) => itemApi.get(id ?? '', signal), enabled: !!id });
  const accounts = useAccountsById();
  const { can } = useSession();
  // Wait for account names when editing so the account pickers show them.
  const waitAccounts = !!id && can('accounting', 'view') && accounts.isPending;
  if (id && (existing.isPending || waitAccounts)) return <PageLoader />;
  if (id && existing.error) return <PageContainer><ErrorState error={existing.error} onRetry={() => void existing.refetch()} /></PageContainer>;
  const item = existing.data;
  const labels = item
    ? { sales: accountName(accounts.data?.get(item.salesAccountId ?? '')), purchase: accountName(accounts.data?.get(item.purchaseAccountId ?? '')), inventory: accountName(accounts.data?.get(item.inventoryAccountId ?? '')) }
    : {};
  return <ItemForm key={item ? `${item.id}-${String(item.version)}` : 'new'} existing={item} labels={labels} />;
}

function ItemForm({ existing, labels }: { existing: Item | undefined; labels: { sales?: string | undefined; purchase?: string | undefined; inventory?: string | undefined } }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useSession();
  const form = useForm<ItemFormValues>({ resolver: zodResolver(itemFormSchema), defaultValues: existing ? itemToForm(existing, labels) : emptyItemForm(), mode: 'onTouched' });
  const { register, control, handleSubmit, setValue, setError, formState } = form;
  const { errors, isDirty } = formState;
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [itemType, sellable, purchasable, salesAccountLabel, purchaseAccountLabel, trackInventory, inventoryAccountLabel] = useWatch({
    control,
    name: ['itemType', 'sellable', 'purchasable', 'salesAccountLabel', 'purchaseAccountLabel', 'trackInventory', 'inventoryAccountLabel'],
  });
  // The inventory account of an item with stock movements is fixed (the backend has the last word).
  const wasTracked = !!existing?.trackInventory;
  const code = codeLabel(itemType);
  const lookupsLimited = !can('accounting', 'view') || !can('gst', 'view');

  const save = useMutation({
    mutationFn: (v: ItemFormValues) => {
      const body = formToBody(v);
      return existing ? itemApi.update(existing.id, { ...body, version: existing.version }) : itemApi.create(body);
    },
    onSuccess: (item) => {
      notify.success(existing ? 'Item updated' : 'Item created', item.name);
      qc.setQueryData(itemKeys.one(item.id), item);
      void qc.invalidateQueries({ queryKey: ['items', 'list'] });
      void qc.invalidateQueries({ queryKey: ['items', 'select'] });
      void navigate(`/inventory/items/${item.id}`, { state: AFTER_SAVE });
    },
    onError: (err) => {
      const e = asApiError(err);
      let attached = applyServerErrors(err, setError);
      const ruleField = e.rule ? RULE_FIELDS[e.rule] : undefined;
      if (ruleField) { setError(ruleField, { type: 'server', message: e.message }); attached++; }
      else if (e.rule?.startsWith('account_')) {
        // "Sales account: …" / "Purchase account: …" (account.service requireUsable).
        const field = e.message.startsWith('Sales account') ? 'salesAccountId' : e.message.startsWith('Purchase account') ? 'purchaseAccountId' : null;
        if (field) { setError(field, { type: 'server', message: e.message }); attached++; }
      }
      setConflict(e.code === 'CONCURRENT_UPDATE');
      if (e.code === 'CONCURRENT_UPDATE') setFormError('Someone else changed this item while you were editing. Reload it to see their changes, then make yours again.');
      else if (attached === 0) setFormError(e.message);
      else setFormError('Some details need attention. They are marked below.');
    },
  });

  const onSubmit = handleSubmit(
    (v) => { setFormError(null); save.mutate(v); },
    () => { setFormError('Some details need attention. They are marked below.'); },
  );
  const title = existing ? `Edit ${existing.name}` : 'New item';

  return (
    <PageContainer width="form">
      <PageHeader
        title={title}
        breadcrumbs={[{ label: 'Items', to: '/inventory/items' }, ...(existing ? [{ label: existing.name, to: `/inventory/items/${existing.id}` }] : []), { label: existing ? 'Edit' : 'New' }]}
      />
      <UnsavedChangesGuard when={isDirty} />
      <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-6">
        {formError && (
          <InlineAlert tone="danger" title="Not saved">
            {formError}
            {conflict && existing && (
              <div className="mt-2">
                <Button size="sm" variant="secondary" icon={<RefreshIcon />} onClick={() => void qc.invalidateQueries({ queryKey: itemKeys.one(existing.id) })}>
                  Reload the latest version
                </Button>
              </div>
            )}
          </InlineAlert>
        )}
        {lookupsLimited && (
          <InlineAlert tone="info" title="Some choices are not available to your role">
            {!can('accounting', 'view') && 'Choosing sales and purchase accounts needs permission to view Accounting; without it the defaults (Sales; Cost of Goods Sold or General Expenses) are used. '}
            {!can('gst', 'view') && 'Choosing a GST rate needs permission to view GST.'}
          </InlineAlert>
        )}
        <Card>
          <CardBody className="space-y-6 pt-6">
            <fieldset>
              <legend className="mb-2 text-sm font-medium text-foreground">Type</legend>
              <div className="flex flex-wrap items-center gap-6">
                {(['goods', 'service'] as const).map((t) => (
                  <label key={t} className="flex items-center gap-2 text-sm text-foreground">
                    <input type="radio" value={t} {...register('itemType')} className="size-4 accent-[var(--accent)]" aria-describedby={errors.itemType ? 'item-type-error' : undefined} />
                    {t === 'goods' ? 'Goods' : 'Service'}
                  </label>
                ))}
              </div>
              {errors.itemType && <p id="item-type-error" className="mt-1.5 text-xs font-medium text-danger">{errors.itemType.message}</p>}
            </fieldset>
            <FormSection title="Item details">
              <FormField label="Name" required error={errors.name?.message} className="md:col-span-2">
                {(f) => <Input {...f} {...register('name')} autoComplete="off" />}
              </FormField>
              <FormField label="SKU" error={errors.sku?.message} hint="Your stock-keeping code. Must be unique.">
                {(f) => <Input {...f} {...register('sku')} className="font-mono" autoComplete="off" maxLength={50} />}
              </FormField>
              <FormField label="Unit" error={errors.unit?.message} hint="Shown on invoice and bill lines, e.g. pcs, kg, hrs.">
                {(f) => (
                  <>
                    <Input {...f} {...register('unit')} list="item-units" autoComplete="off" maxLength={20} />
                    <datalist id="item-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
                  </>
                )}
              </FormField>
              <FormField label={`${code} code`} error={errors.hsnSac?.message} hint={itemType === 'service' ? 'SAC for services: 6 digits starting with 99, e.g. 998314.' : 'HSN for goods: 4, 6 or 8 digits, e.g. 8471.'}>
                {(f) => <Input {...f} {...register('hsnSac')} inputMode="numeric" maxLength={8} className="font-mono" autoComplete="off" />}
              </FormField>
              <FormField label="GST rate" error={errors.taxRateId?.message} hint="Default rate on invoice and bill lines; you can change it per line.">
                {(f) => <Controller control={control} name="taxRateId" render={({ field }) => <TaxRateSelect {...f} value={field.value} onChange={(v) => { field.onChange(v); }} />} />}
              </FormField>
              <FormField label="Description" error={errors.description?.message} className="md:col-span-2" hint="Fills the line description on documents.">
                {(f) => <Textarea {...f} {...register('description')} rows={3} maxLength={2000} />}
              </FormField>
            </FormSection>
          </CardBody>
        </Card>

        <div className="grid gap-6 md:grid-cols-2">
          <Card>
            <CardBody className="space-y-4 pt-5">
              <Controller
                control={control}
                name="sellable"
                render={({ field }) => (
                  <div className="flex items-center gap-2">
                    <Checkbox id="item-sellable" checked={field.value} onCheckedChange={(v) => { field.onChange(v); }} />
                    <Label htmlFor="item-sellable" className="text-base font-semibold text-foreground">Sales information</Label>
                  </div>
                )}
              />
              {errors.sellable && <p className="text-xs font-medium text-danger" role="alert">{errors.sellable.message}</p>}
              <p className="text-[13px] text-muted-foreground">{sellable ? 'This item can be chosen on estimates, orders and invoices.' : 'Not sold. Tick to sell this item.'}</p>
              {sellable && (
                <>
                  <FormField label="Selling price (₹)" error={errors.sellingPrice?.message} hint="Per unit, before GST unless the document says prices include tax.">
                    {(f) => <Input {...f} {...register('sellingPrice')} inputMode="decimal" className="tabular" autoComplete="off" />}
                  </FormField>
                  <FormField label="Sales account" error={errors.salesAccountId?.message} hint="Leave empty to use Sales.">
                    {(f) => (
                      <Controller
                        control={control}
                        name="salesAccountId"
                        render={({ field }) => (
                          <AccountSelect
                            {...f}
                            types={['income']}
                            clearable
                            disabled={!can('accounting', 'view')}
                            placeholder="Sales (default)"
                            value={field.value}
                            selectedLabel={salesAccountLabel}
                            onChange={(v, o) => { field.onChange(v); setValue('salesAccountLabel', o?.label); }}
                          />
                        )}
                      />
                    )}
                  </FormField>
                </>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardBody className="space-y-4 pt-5">
              <Controller
                control={control}
                name="purchasable"
                render={({ field }) => (
                  <div className="flex items-center gap-2">
                    <Checkbox id="item-purchasable" checked={field.value} onCheckedChange={(v) => { field.onChange(v); }} />
                    <Label htmlFor="item-purchasable" className="text-base font-semibold text-foreground">Purchase information</Label>
                  </div>
                )}
              />
              <p className="text-[13px] text-muted-foreground">{purchasable ? 'This item can be chosen on purchase orders and bills.' : 'Not bought. Tick to buy this item.'}</p>
              {purchasable && (
                <>
                  <FormField label="Purchase price (₹)" error={errors.purchasePrice?.message} hint="What you usually pay per unit, before GST.">
                    {(f) => <Input {...f} {...register('purchasePrice')} inputMode="decimal" className="tabular" autoComplete="off" />}
                  </FormField>
                  <FormField label="Purchase account" error={errors.purchaseAccountId?.message} hint={`Leave empty to use ${itemType === 'goods' ? 'Cost of Goods Sold' : 'General Expenses'}.`}>
                    {(f) => (
                      <Controller
                        control={control}
                        name="purchaseAccountId"
                        render={({ field }) => (
                          <PurchaseAccountSelect
                            {...f}
                            clearable
                            disabled={!can('accounting', 'view')}
                            placeholder={`${itemType === 'goods' ? 'Cost of Goods Sold' : 'General Expenses'} (default)`}
                            value={field.value}
                            selectedLabel={purchaseAccountLabel}
                            onChange={(v, o) => { field.onChange(v); setValue('purchaseAccountLabel', o?.label); }}
                          />
                        )}
                      />
                    )}
                  </FormField>
                </>
              )}
            </CardBody>
          </Card>
        </div>

        <Card>
          <CardBody className="space-y-4 pt-5">
            <Controller
              control={control}
              name="trackInventory"
              render={({ field }) => (
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="item-track-inventory"
                    checked={field.value}
                    disabled={itemType !== 'goods'}
                    aria-describedby={errors.trackInventory ? 'item-track-inventory-error' : 'item-track-inventory-hint'}
                    onCheckedChange={(v) => { field.onChange(v === true); }}
                  />
                  <Label htmlFor="item-track-inventory" className="text-base font-semibold text-foreground">Track inventory for this item</Label>
                </div>
              )}
            />
            {errors.trackInventory && <p id="item-track-inventory-error" className="text-xs font-medium text-danger" role="alert">{errors.trackInventory.message}</p>}
            <p id="item-track-inventory-hint" className="text-[13px] text-muted-foreground">
              {itemType !== 'goods'
                ? 'Only goods can track inventory; services have no stock.'
                : trackInventory
                  ? 'Stock is counted per warehouse and valued first-in first-out: bills add stock, invoices take it out and book its cost to the purchase account (Cost of Goods Sold). Tracking can be switched on only before the item is on approved documents, and off only while it has no stock movements.'
                  : 'Switch on to count stock per warehouse and book the cost of goods sold when you invoice. It can be switched on only before the item is used on approved documents.'}
            </p>
            {itemType === 'goods' && trackInventory && (
              <div className="grid gap-4 md:grid-cols-2">
                <FormField label="Inventory account" error={errors.inventoryAccountId?.message} hint={wasTracked ? 'The asset account that holds the value of the stock. It cannot change once the item has stock movements.' : 'The asset account that holds the value of the stock. Leave empty to use Inventory Asset.'}>
                  {(f) => (
                    <Controller
                      control={control}
                      name="inventoryAccountId"
                      render={({ field }) => (
                        <AccountSelect
                          {...f}
                          types={['asset']}
                          subtypes={['stock', 'other_current_asset']}
                          clearable
                          disabled={!can('accounting', 'view')}
                          placeholder="Inventory Asset (default)"
                          value={field.value}
                          selectedLabel={inventoryAccountLabel}
                          onChange={(v, o) => { field.onChange(v); setValue('inventoryAccountLabel', o?.label); }}
                        />
                      )}
                    />
                  )}
                </FormField>
                <FormField label="Reorder level" error={errors.reorderLevel?.message} hint="The item is flagged as low stock when the stock on hand in all warehouses falls to this level.">
                  {(f) => <Input {...f} {...register('reorderLevel')} inputMode="decimal" className="tabular" autoComplete="off" />}
                </FormField>
              </div>
            )}
            {itemType === 'goods' && trackInventory && !existing?.trackInventory && (
              <InlineAlert tone="info">After saving, enter the opening stock per warehouse on the item’s Stock tab, or record a bill to bring stock in.</InlineAlert>
            )}
          </CardBody>
        </Card>

        <FormActions>
          <Button type="submit" loading={save.isPending}>{existing ? 'Save changes' : 'Save item'}</Button>
          <Button variant="outline" asChild>
            <Link to={existing ? `/inventory/items/${existing.id}` : '/inventory/items'}>Cancel</Link>
          </Button>
        </FormActions>
      </form>
    </PageContainer>
  );
}
