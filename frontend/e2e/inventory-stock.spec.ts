import { expect, test, type Page } from '@playwright/test';
import { authFile, expectAccessible, settle, trackErrors } from './support';
import { stamp } from './trade-support';

test.use({ storageState: authFile('admin', '9001') });

/** A mutation through the API, as the app sends it (the CSRF guard needs the header). */
async function api<T>(page: Page, method: 'post' | 'put' | 'delete', url: string, data?: unknown): Promise<T> {
  const res = await page.request[method](url, { ...(data === undefined ? {} : { data }), headers: { 'X-App-Request': '1' } });
  expect(res.ok(), `${method.toUpperCase()} ${url} → ${String(res.status())}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? (undefined as T) : ((await res.json()) as { data: T }).data;
}
async function get<T>(page: Page, url: string): Promise<T> {
  const res = await page.request.get(url);
  expect(res.ok(), `GET ${url} → ${String(res.status())}`).toBe(true);
  return ((await res.json()) as { data: T }).data;
}

interface Doc { id: string; version: number; status: string }
interface Summary { rows: { itemId: string; stockOnHand: string; inTransit: string; byWarehouse: { warehouseId: string; quantity: string }[] }[] }

const onHand = async (page: Page, itemId: string) => {
  const s = await get<Summary>(page, `/api/v1/inventory/reports/inventory-summary?includeInactive=true`);
  const row = s.rows.find((r) => r.itemId === itemId);
  expect(row, 'item is in the inventory summary').toBeTruthy();
  const at = (w: string) => Number(row?.byWarehouse.find((b) => b.warehouseId === w)?.quantity ?? '0');
  return { total: Number(row?.stockOnHand), inTransit: Number(row?.inTransit), at };
};

/** Clicks an action on a detail page and confirms it in the dialog. */
async function act(page: Page, action: string) {
  await page.getByRole('main').getByRole('button', { name: action, exact: true }).click();
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await dialog.getByRole('button', { name: action, exact: true }).click();
  await expect(dialog).toBeHidden();
}

test('stock moves only through approved adjustments and transfers, per warehouse, and never below zero', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = trackErrors(page);
  const n = stamp();
  await page.goto('/inventory/stock');
  await expect(page.getByRole('heading', { level: 1, name: 'Stock & Warehouses' })).toBeVisible();
  await expect(page).toHaveTitle('Stock & Warehouses - CORREM BOOKS');

  // Two warehouses and an item that tracks stock
  const a = await api<Doc>(page, 'post', '/api/v1/warehouses', { name: `E2E Store A ${n}` });
  const b = await api<Doc>(page, 'post', '/api/v1/warehouses', { name: `E2E Store B ${n}` });
  const item = await api<Doc>(page, 'post', '/api/v1/items', {
    itemType: 'goods', name: `E2E Stocked ${n}`, unit: 'pcs', sellable: true, sellingPrice: '150', purchasable: true, purchasePrice: '100', trackInventory: true,
  });
  await page.goto('/inventory/warehouses');
  await expect(page.getByRole('main')).toContainText(`E2E Store A ${n}`);
  await expectAccessible(page, 'Warehouses');

  // A draft adjustment moves nothing; approving it in the app does
  const adj = await api<Doc>(page, 'post', '/api/v1/inventory-adjustments', {
    mode: 'quantity', warehouseId: a.id, reason: 'E2E stock count', lines: [{ itemId: item.id, quantityAdjusted: '10', unitCost: '100' }],
  });
  expect((await onHand(page, item.id)).total).toBe(0);
  await page.goto(`/inventory/adjustments/${adj.id}`);
  await expect(page.getByRole('main')).toContainText('E2E stock count');
  await act(page, 'Adjust stock');
  await expect(page.getByRole('main').getByRole('button', { name: 'Adjust stock', exact: true })).toHaveCount(0);
  expect((await get<Doc>(page, `/api/v1/inventory-adjustments/${adj.id}`)).status).toBe('adjusted');
  let q = await onHand(page, item.id);
  expect([q.total, q.at(a.id), q.at(b.id)]).toEqual([10, 10, 0]);
  await expectAccessible(page, 'Inventory adjustment');

  // Transfer 4 from A to B: in transit after initiating, at B after receiving; the total never changes
  const tr = await api<Doc>(page, 'post', '/api/v1/transfer-orders', { fromWarehouseId: a.id, toWarehouseId: b.id, lines: [{ itemId: item.id, quantity: '4' }] });
  await page.goto(`/inventory/transfer-orders/${tr.id}`);
  await act(page, 'Initiate transfer');
  await expect(page.getByRole('main').getByRole('button', { name: 'Receive goods', exact: true })).toBeVisible();
  q = await onHand(page, item.id);
  expect([q.at(a.id), q.inTransit]).toEqual([6, 4]);
  await act(page, 'Receive goods');
  expect((await get<Doc>(page, `/api/v1/transfer-orders/${tr.id}`)).status).toBe('transferred');
  q = await onHand(page, item.id);
  expect([q.total, q.at(a.id), q.at(b.id), q.inTransit]).toEqual([10, 6, 4, 0]);
  await expectAccessible(page, 'Transfer order');

  // Moving more than B holds is refused by the server, and the app says so instead of pretending
  const big = await api<Doc>(page, 'post', '/api/v1/transfer-orders', { fromWarehouseId: b.id, toWarehouseId: a.id, lines: [{ itemId: item.id, quantity: '5' }] });
  await page.goto(`/inventory/transfer-orders/${big.id}`);
  await page.getByRole('main').getByRole('button', { name: 'Transfer now', exact: true }).click();
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await dialog.getByRole('button', { name: 'Transfer now', exact: true }).click();
  await expect(page.getByRole('alert').or(page.locator('[data-sonner-toast]')).first()).toBeVisible();
  expect((await get<Doc>(page, `/api/v1/transfer-orders/${big.id}`)).status).toBe('draft');
  q = await onHand(page, item.id);
  expect([q.at(a.id), q.at(b.id)]).toEqual([6, 4]);

  // The stock page and the valuation agree with the ledger
  await page.goto('/inventory/stock');
  await expect(page.getByRole('main')).toContainText(`E2E Stocked ${n}`);
  await settle(page);
  expect(errors.filter((e) => !/status of 4(09|22)/.test(e))).toEqual([]);
});
