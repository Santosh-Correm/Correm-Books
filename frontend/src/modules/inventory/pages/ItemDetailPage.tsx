import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { errorMessage } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { AttachmentsPanel } from '@/components/common/attachments-panel';
import { AuditTrail } from '@/components/common/audit-trail';
import { DescriptionList } from '@/components/data-display/description-list';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DeleteIcon, EditIcon, MoreIcon } from '@/constants/icons';
import { formatDateTime } from '@/utils/dates';
import { formatPercent, formatQuantity } from '@/utils/money';
import { accountName, codeLabel, itemApi, itemKeys, itemTypeLabel, useAccountsById, useAllTaxRates, type Item } from '../api';
import { ItemStockPanel } from '../components/item-stock-panel';

const dash = <span className="text-muted-foreground">—</span>;

/** One item: details, sales and purchase information, files and history (Zoho's item page). */
export default function ItemDetailPage() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [tab, setTab] = useState(() => (['overview', 'stock', 'files', 'history'].includes(params.get('tab') ?? '') ? (params.get('tab') ?? 'overview') : 'overview'));
  const [confirm, setConfirm] = useState<'delete' | 'status' | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // Off once deleted, so the record is not fetched again (404) while the page unmounts.
  const [deleted, setDeleted] = useState(false);
  const q = useQuery({ queryKey: itemKeys.one(id), queryFn: ({ signal }) => itemApi.get(id, signal), enabled: !deleted });
  const rates = useAllTaxRates();
  const accounts = useAccountsById();

  const status = useMutation({
    mutationFn: (i: Item) => itemApi.setStatus(i.id, i.version, i.status === 'active' ? 'inactive' : 'active'),
    onSuccess: (i) => {
      qc.setQueryData(itemKeys.one(i.id), i);
      void qc.invalidateQueries({ queryKey: ['items', 'list'] });
      void qc.invalidateQueries({ queryKey: ['items', 'select'] });
      notify.success(i.status === 'active' ? 'Item marked active' : 'Item marked inactive', i.name);
      setConfirm(null);
    },
    onError: (e) => {
      notify.error(e, 'Could not change the status');
      setConfirm(null);
      void q.refetch();
    },
  });
  const remove = useMutation({
    mutationFn: () => itemApi.remove(id),
    onSuccess: () => {
      notify.success('Item deleted');
      setDeleted(true);
      void qc.invalidateQueries({ queryKey: ['items', 'list'] });
      void qc.invalidateQueries({ queryKey: ['items', 'select'] });
      void Promise.resolve(navigate('/inventory/items', { replace: true })).then(() => { qc.removeQueries({ queryKey: itemKeys.one(id) }); });
    },
    onError: (e) => {
      // The backend refuses items used on invoices or bills; keep its reason on the page.
      setDeleteError(errorMessage(e));
      notify.error(e, 'Could not delete this item');
      setConfirm(null);
    },
  });

  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  const item = q.data;
  const rate = item.taxRateId ? rates.data?.find((r) => r.id === item.taxRateId) : undefined;
  const rateText: ReactNode = !item.taxRateId
    ? 'No GST'
    : rate
      ? `${rate.name} (${formatPercent(rate.ratePercent)})${rate.isActive ? '' : ' · inactive rate'}`
      : can('gst', 'view') ? dash : <span className="text-muted-foreground">Set (viewing GST rates needs GST permission)</span>;
  const account = (accId: string | null): ReactNode => {
    if (!accId) return dash;
    const name = accountName(accounts.data?.get(accId));
    if (name) return name;
    return can('accounting', 'view') ? dash : <span className="text-muted-foreground">Set (viewing accounts needs Accounting permission)</span>;
  };
  const canEdit = can('items', 'edit');
  const canDelete = can('items', 'delete');

  return (
    <PageContainer>
      <PageHeader
        title={item.name}
        documentTitle={`${item.name} · Items`}
        breadcrumbs={[{ label: 'Items', to: '/inventory/items' }, { label: item.name }]}
        status={
          <>
            <StatusBadge status={item.status} />
            <Badge tone="neutral">{itemTypeLabel(item.itemType)}</Badge>
            {item.trackInventory && <Badge tone="info">Tracks inventory</Badge>}
          </>
        }
        description={item.sku ? `SKU ${item.sku}` : undefined}
        actions={
          <>
            {canEdit && (
              <Button variant="outline" asChild icon={<EditIcon />}>
                <Link to={`/inventory/items/${item.id}/edit`}>Edit</Link>
              </Button>
            )}
            {(canEdit || canDelete) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More item actions">
                    <MoreIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuLabel>{item.name}</DropdownMenuLabel>
                  {canEdit && <DropdownMenuItem onSelect={() => { setConfirm('status'); }}>{item.status === 'active' ? 'Mark as inactive' : 'Mark as active'}</DropdownMenuItem>}
                  {canDelete && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem destructive onSelect={() => { setDeleteError(null); setConfirm('delete'); }}>
                        <DeleteIcon aria-hidden="true" /> Delete
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      {deleteError && (
        <InlineAlert tone="warning" title="This item was not deleted" className="mb-6">
          {deleteError}
        </InlineAlert>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList label="Item sections" className="print-hidden">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          {item.itemType === 'goods' && <TabsTrigger value="stock">Stock</TabsTrigger>}
          <TabsTrigger value="files">Attachments</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <div className="grid gap-6 xl:grid-cols-3">
            <div className="space-y-6 xl:col-span-2">
              <Card>
                <CardHeader title="Details" />
                <CardBody>
                  <DescriptionList
                    items={[
                      { label: 'Type', value: itemTypeLabel(item.itemType) },
                      { label: 'SKU', value: item.sku ? <span className="font-mono">{item.sku}</span> : dash },
                      { label: 'Unit', value: item.unit ?? dash },
                      { label: `${codeLabel(item.itemType)} code`, value: item.hsnSac ? <span className="font-mono">{item.hsnSac}</span> : dash },
                      { label: 'GST rate', value: rateText },
                      { label: 'Description', value: item.description ? <span className="whitespace-pre-line">{item.description}</span> : dash, wide: true },
                    ]}
                  />
                </CardBody>
              </Card>
              <div className="grid gap-6 md:grid-cols-2">
                <Card>
                  <CardHeader title="Sales information" description={item.sellable ? 'Can be chosen on estimates, orders and invoices.' : 'Not sold.'} />
                  <CardBody>
                    {item.sellable ? (
                      <DescriptionList columns={1} items={[{ label: 'Selling price', value: <Money value={item.sellingPrice} /> }, { label: 'Sales account', value: account(item.salesAccountId) }]} />
                    ) : (
                      <p className="text-sm text-muted-foreground">This item is not set up for sale.</p>
                    )}
                  </CardBody>
                </Card>
                <Card>
                  <CardHeader title="Purchase information" description={item.purchasable ? 'Can be chosen on purchase orders and bills.' : 'Not bought.'} />
                  <CardBody>
                    {item.purchasable ? (
                      <DescriptionList columns={1} items={[{ label: 'Purchase price', value: <Money value={item.purchasePrice} /> }, { label: 'Purchase account', value: account(item.purchaseAccountId) }]} />
                    ) : (
                      <p className="text-sm text-muted-foreground">This item is not set up for purchase.</p>
                    )}
                  </CardBody>
                </Card>
              </div>
            </div>
            <div className="space-y-6">
              <Card>
                <CardHeader title="Inventory" />
                <CardBody className="space-y-3">
                  {item.trackInventory ? (
                    <>
                      <DescriptionList
                        columns={1}
                        items={[
                          { label: 'Stock on hand', value: `${formatQuantity(item.stockOnHand ?? '0')}${item.unit ? ` ${item.unit}` : ''}` },
                          { label: 'Reorder level', value: item.reorderLevel === null ? dash : `${formatQuantity(item.reorderLevel)}${item.unit ? ` ${item.unit}` : ''}` },
                          { label: 'Inventory account', value: account(item.inventoryAccountId) },
                        ]}
                      />
                      <Button variant="link" size="sm" onClick={() => { setTab('stock'); }}>Stock by warehouse and movements</Button>
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {item.itemType === 'goods' ? 'This item does not track inventory: no stock is counted and invoices book no cost of goods sold.' : 'Services have no stock.'}
                    </p>
                  )}
                </CardBody>
              </Card>
              <Card>
                <CardHeader title="Record" />
                <CardBody>
                  <DescriptionList columns={1} items={[{ label: 'Created', value: formatDateTime(item.createdAt) }, { label: 'Last changed', value: formatDateTime(item.updatedAt) }]} />
                </CardBody>
              </Card>
            </div>
          </div>
        </TabsContent>
        {item.itemType === 'goods' && <TabsContent value="stock">{tab === 'stock' && <ItemStockPanel item={item} />}</TabsContent>}
        <TabsContent value="files">{tab === 'files' && <AttachmentsPanel entityType="item" entityId={item.id} resource="items" />}</TabsContent>
        <TabsContent value="history">{tab === 'history' && <AuditTrail entityType="item" entityId={item.id} />}</TabsContent>
      </Tabs>

      <ConfirmDialog
        open={confirm === 'status'}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title={item.status === 'active' ? `Mark ${item.name} as inactive?` : `Mark ${item.name} as active?`}
        description={item.status === 'active' ? 'Inactive items cannot be chosen on new documents. Documents that already use it are not affected.' : `${item.name} can be chosen on new documents again.`}
        confirmLabel={item.status === 'active' ? 'Mark inactive' : 'Mark active'}
        tone="primary"
        pending={status.isPending}
        onConfirm={() => { status.mutate(item); }}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title={`Delete ${item.name}?`}
        description="This cannot be undone. An item used on invoices or bills cannot be deleted; mark it inactive instead."
        confirmLabel="Delete"
        pending={remove.isPending}
        onConfirm={() => { remove.mutate(); }}
      />
    </PageContainer>
  );
}
