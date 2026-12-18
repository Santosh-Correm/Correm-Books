/**
 * Attachments (Module 16) across modules: files on bills, expenses,
 * journals, delivery challans and purchase returns. Type from the bytes (not the name), random file names in the
 * organisation's own folder, size and count limits, record-level permissions,
 * organisation isolation, safe downloads, and removal of a record's files when
 * the record is deleted. Test organisations 9001/9002 only.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

const MAX_BYTES = 8192;

let rt: TestRuntime;
let admin: Books;
let staff: Books;
let viewer: Books;
let beta: Books;
let orgId: number;
let billId: string;
let journalId: string;
let vendorId: string;

interface Attachment {
  id: string;
  entityType: string;
  entityId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
}

const pdf = (text: string) => Buffer.from(`%PDF-1.7\n% ${text}\n%%EOF\n`, 'latin1');
const octet = { 'Content-Type': 'application/octet-stream' };
const upload = (who: Books, entityType: string, entityId: string, fileName: string, content: Buffer) =>
  who.post(`/attachments?entityType=${entityType}&entityId=${entityId}&fileName=${encodeURIComponent(fileName)}`, content, octet);
const attachmentsDir = () => path.join(rt.config.dataDir, 'orgs', String(orgId), 'attachments');

beforeAll(async () => {
  rt = await startTestRuntime({ ATTACHMENT_MAX_BYTES: String(MAX_BYTES) });
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  staff = await Books.signIn(rt, 'staff', '9001');
  viewer = await Books.signIn(rt, 'viewer', '9001');
  beta = await Books.signIn(rt, 'beta-admin', '9002');
  const { rows } = await rt.sql.query<{ id: string }>("SELECT id FROM organisations WHERE platform_org_id = '9001'");
  orgId = Number(rows[0]?.id);
  await admin.registerForGst('27');
  vendorId = (await admin.ok<{ id: string }>(admin.post('/vendors', { displayName: 'Pune Supplies', gstTreatment: 'registered_business', gstin: testGstin('27', 'AABCS1234E') }), 201)).id;
  billId = (await admin.ok<{ id: string }>(admin.post('/bills', { vendorId, billNumber: 'PS-9', lines: [{ description: 'Paper', quantity: '1', rate: '100' }] }), 201)).id;
  const cash = await admin.accountId('petty_cash');
  const equity = await admin.accountId('owners_equity');
  journalId = (
    await admin.ok<{ id: string }>(
      admin.post('/journals', { date: '2026-11-01', reference: 'Capital', lines: [{ accountId: cash, debit: '100.00' }, { accountId: equity, credit: '100.00' }] }),
      201,
    )
  ).id;
});

afterAll(async () => {
  await rt.close();
});

describe('upload and download', () => {
  let invoiceScan: Attachment;

  it('stores the file under a random name in the organisation folder and returns its details', async () => {
    const content = pdf('vendor invoice PS-9');
    invoiceScan = await admin.ok<Attachment>(upload(admin, 'bill', billId, '..\\scans\\PS-9 "final".pdf', content), 201);
    expect(invoiceScan).toMatchObject({ entityType: 'bill', entityId: billId, fileName: 'PS-9 final.pdf', contentType: 'application/pdf', sizeBytes: content.length });
    expect(invoiceScan.sha256).toBe(createHash('sha256').update(content).digest('hex'));
    const files = await readdir(attachmentsDir());
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(await readFile(path.join(attachmentsDir(), files[0] ?? ''))).toEqual(content);
  });

  it('lists the record’s files and serves them only as safe downloads', async () => {
    expect((await admin.ok<Attachment[]>(admin.get(`/attachments?entityType=bill&entityId=${billId}`))).map((a) => a.id)).toEqual([invoiceScan.id]);
    const res = await admin.client.getBinary(`/api/v1/attachments/${invoiceScan.id}/download`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="PS-9 final.pdf"; filename*=UTF-8''PS-9%20final.pdf`);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain('sandbox');
    expect(res.body).toEqual(pdf('vendor invoice PS-9'));
  });

  it('decides the type from the bytes, never from the name', async () => {
    await admin.fails(upload(admin, 'bill', billId, 'invoice.pdf', Buffer.from('<!DOCTYPE html><script>alert(1)</script>')), 422, 'file_type_not_allowed');
    await admin.fails(upload(admin, 'bill', billId, 'invoice.pdf', Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03])), 422, 'file_type_not_allowed');
    const csv = await admin.ok<Attachment>(upload(admin, 'bill', billId, 'items.csv', Buffer.from('Item,Qty\r\nPaper,1\r\n')), 201);
    expect(csv).toMatchObject({ contentType: 'text/csv; charset=utf-8', fileName: 'items.csv' });
  });

  it('refuses empty, oversized, duplicate and non-binary uploads', async () => {
    await admin.fails(upload(admin, 'bill', billId, 'empty.pdf', Buffer.alloc(0)), 422, 'file_empty');
    await admin.fails(upload(admin, 'bill', billId, 'big.pdf', Buffer.concat([pdf('big'), Buffer.alloc(MAX_BYTES, 0x20)])), 413, 'PAYLOAD_TOO_LARGE');
    await admin.fails(upload(admin, 'bill', billId, 'again.pdf', pdf('vendor invoice PS-9')), 422, 'attachment_duplicate');
    await admin.fails(admin.post(`/attachments?entityType=bill&entityId=${billId}&fileName=x.pdf`, { file: 'base64…' }), 400, 'BAD_REQUEST');
    await admin.fails(upload(admin, 'bill', '00000000-0000-4000-8000-000000000000', 'x.pdf', pdf('x')), 404, 'RESOURCE_NOT_FOUND');
    await admin.fails(upload(admin, 'invoice', billId, 'x.pdf', pdf('x')), 404, 'RESOURCE_NOT_FOUND'); // a bill id is not an invoice
  });

  it('allows at most 10 files per record', async () => {
    const existing = (await admin.ok<Attachment[]>(admin.get(`/attachments?entityType=bill&entityId=${billId}`))).length;
    for (let i = existing; i < 10; i++) await admin.ok(upload(admin, 'bill', billId, `note-${String(i)}.txt`, Buffer.from(`note ${String(i)}`)), 201);
    await admin.fails(upload(admin, 'bill', billId, 'note-11.txt', Buffer.from('one too many')), 422, 'attachment_limit');
  });

  it('removes the row and the file', async () => {
    const before = await readdir(attachmentsDir());
    expect((await admin.delete(`/attachments/${invoiceScan.id}`)).status).toBe(204);
    expect(await readdir(attachmentsDir())).toHaveLength(before.length - 1);
    await admin.fails(admin.get(`/attachments/${invoiceScan.id}`), 404, 'RESOURCE_NOT_FOUND');
  });
});

describe('record lifecycle and storage faults', () => {
  const storedNameOf = async (attachmentId: string) => {
    const db = await rt.tenants.get(orgId);
    return (await db.attachment.findFirstOrThrow({ where: { id: attachmentId } })).storedName;
  };

  it('deleting a draft bill or an unused customer removes their files, rows and stored bytes', async () => {
    const draft = (await admin.ok<{ id: string }>(admin.post('/bills', { vendorId, billNumber: 'PS-10', lines: [{ description: 'Ink', quantity: '2', rate: '50' }] }), 201)).id;
    const customer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Short-lived Customer', gstTreatment: 'consumer', placeOfSupply: '27' }), 201)).id;
    const onBill = [
      await admin.ok<Attachment>(upload(admin, 'bill', draft, 'quote.pdf', pdf('quote PS-10')), 201),
      await admin.ok<Attachment>(upload(admin, 'bill', draft, 'note.txt', Buffer.from('deliver on Monday')), 201),
    ];
    const onCustomer = await admin.ok<Attachment>(upload(admin, 'customer', customer, 'kyc.pdf', pdf('kyc')), 201);
    const stored = await Promise.all([...onBill, onCustomer].map((a) => storedNameOf(a.id)));
    expect(await readdir(attachmentsDir())).toEqual(expect.arrayContaining(stored));

    expect((await admin.delete(`/bills/${draft}`)).status).toBe(204);
    expect((await admin.delete(`/customers/${customer}`)).status).toBe(204);
    for (const a of [...onBill, onCustomer]) await admin.fails(admin.get(`/attachments/${a.id}`), 404, 'RESOURCE_NOT_FOUND');
    const left = await readdir(attachmentsDir());
    for (const name of stored) expect(left).not.toContain(name);

    const db = await rt.tenants.get(orgId);
    const removed = await db.outboxEvent.findMany({ where: { aggregateId: { in: [...onBill, onCustomer].map((a) => a.id) }, eventType: 'documents.attachment.removed' } });
    expect(removed).toHaveLength(3);
    const audit = await db.auditLog.findMany({ where: { action: 'attachment.removed', entityId: { in: [draft, customer] } } });
    expect(audit.map((r) => (r.metadata as { reason?: string }).reason)).toEqual(['record_deleted', 'record_deleted', 'record_deleted']);
    await admin.fails(upload(admin, 'bill', draft, 'late.pdf', pdf('late')), 404, 'RESOURCE_NOT_FOUND');
  });

  it('a file missing from storage is a 404, not a server error', async () => {
    const a = await admin.ok<Attachment>(upload(admin, 'manual_journal', journalId, 'lost.pdf', pdf('will go missing')), 201);
    await unlink(path.join(attachmentsDir(), await storedNameOf(a.id)));
    await admin.fails(admin.get(`/attachments/${a.id}/download`), 404, 'RESOURCE_NOT_FOUND');
    expect((await admin.delete(`/attachments/${a.id}`)).status).toBe(204); // removing it still works
  });
});

describe('permissions and isolation', () => {
  it("needs the record's own permission as well as documents permission", async () => {
    await staff.ok(upload(staff, 'bill', billId, 'staff.pdf', pdf('staff copy')), 201);
    await staff.fails(upload(staff, 'manual_journal', journalId, 'board.pdf', pdf('resolution')), 403, 'FORBIDDEN'); // staff cannot edit accounting
    const journalFile = await admin.ok<Attachment>(upload(admin, 'manual_journal', journalId, 'board.pdf', pdf('resolution')), 201);
    await viewer.ok(viewer.get(`/attachments/${journalFile.id}`));
    await viewer.fails(upload(viewer, 'bill', billId, 'viewer.pdf', pdf('viewer')), 403, 'FORBIDDEN');
    await viewer.fails(viewer.delete(`/attachments/${journalFile.id}`), 403, 'FORBIDDEN');
  });

  it('lets only roles with delete permission remove a file, even one they uploaded', async () => {
    const files = await admin.ok<Attachment[]>(admin.get(`/attachments?entityType=bill&entityId=${billId}`));
    const staffFile = files.find((a) => a.fileName === 'staff.pdf');
    expect(staffFile).toBeDefined();
    await staff.fails(staff.delete(`/attachments/${staffFile?.id ?? ''}`), 403, 'FORBIDDEN');
    expect((await admin.delete(`/attachments/${staffFile?.id ?? ''}`)).status).toBe(204);
  });

  it('hides files from other organisations', async () => {
    const file = (await admin.ok<Attachment[]>(admin.get(`/attachments?entityType=bill&entityId=${billId}`)))[0];
    expect(file).toBeDefined();
    await beta.fails(beta.get(`/attachments/${file?.id ?? ''}`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.get(`/attachments/${file?.id ?? ''}/download`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.delete(`/attachments/${file?.id ?? ''}`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.get(`/attachments?entityType=bill&entityId=${billId}`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(upload(beta, 'bill', billId, 'x.pdf', pdf('x')), 404, 'RESOURCE_NOT_FOUND');
  });

  it('requires a session', async () => {
    const anonymous = new Books(new (admin.client.constructor as new (app: unknown) => typeof admin.client)(rt.app));
    await anonymous.fails(anonymous.get(`/attachments?entityType=bill&entityId=${billId}`), 401);
  });
});

describe('delivery challans and purchase returns', () => {
  let challanId: string;
  let returnId: string;
  let customerId: string;

  const newChallan = async () =>
    (await admin.ok<{ id: string }>(admin.post('/delivery-challans', { customerId, challanDate: '2026-11-01', challanType: 'job_work', lines: [{ description: 'Sample cartons', quantity: '2', rate: '100' }] }), 201)).id;
  const newReturn = async (billNumber: string) => {
    const draft = await admin.ok<{ id: string; version: number }>(admin.post('/bills', { vendorId, billNumber, billDate: '2026-11-02', lines: [{ description: 'Cartons', quantity: '5', rate: '100' }] }), 201);
    await admin.ok(admin.post(`/bills/${draft.id}/approve`, { version: draft.version }));
    const q = await admin.ok<{ lines: { billLineId: string }[] }>(admin.get(`/bills/${draft.id}/returnable-quantities`));
    return (await admin.ok<{ id: string }>(admin.post('/purchase-returns', { billId: draft.id, returnDate: '2026-11-05', lines: [{ billLineId: q.lines[0]?.billLineId, quantity: '2' }] }), 201)).id;
  };

  beforeAll(async () => {
    customerId = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Challan Customer', gstTreatment: 'consumer', placeOfSupply: '27' }), 201)).id;
    challanId = await newChallan();
    returnId = await newReturn('PS-RET-1');
  });

  it('uploads, lists, downloads and removes files on both', async () => {
    for (const [entityType, entityId] of [['delivery_challan', challanId], ['purchase_return', returnId]] as const) {
      const content = pdf(`${entityType} proof`);
      const a = await admin.ok<Attachment>(upload(admin, entityType, entityId, 'proof.pdf', content), 201);
      expect(a).toMatchObject({ entityType, entityId, fileName: 'proof.pdf', contentType: 'application/pdf', sizeBytes: content.length });
      expect((await admin.ok<Attachment[]>(admin.get(`/attachments?entityType=${entityType}&entityId=${entityId}`))).map((x) => x.id)).toEqual([a.id]);
      const res = await admin.client.getBinary(`/api/v1/attachments/${a.id}/download`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.body).toEqual(content);
      expect((await admin.delete(`/attachments/${a.id}`)).status).toBe(204);
      expect(await admin.ok<Attachment[]>(admin.get(`/attachments?entityType=${entityType}&entityId=${entityId}`))).toEqual([]);
    }
    // The id must belong to a record of that type.
    await admin.fails(upload(admin, 'delivery_challan', returnId, 'x.pdf', pdf('x')), 404, 'RESOURCE_NOT_FOUND');
    await admin.fails(upload(admin, 'purchase_return', challanId, 'x.pdf', pdf('x')), 404, 'RESOURCE_NOT_FOUND');
  });

  it('follows the record permissions: staff upload, viewers read only, only roles with delete remove', async () => {
    const onChallan = await staff.ok<Attachment>(upload(staff, 'delivery_challan', challanId, 'signed.pdf', pdf('signed challan')), 201);
    const onReturn = await staff.ok<Attachment>(upload(staff, 'purchase_return', returnId, 'debit-note.pdf', pdf('vendor acknowledgement')), 201);
    for (const a of [onChallan, onReturn]) {
      await viewer.ok(viewer.get(`/attachments/${a.id}`));
      expect((await viewer.client.getBinary(`/api/v1/attachments/${a.id}/download`)).status).toBe(200);
      await viewer.fails(viewer.delete(`/attachments/${a.id}`), 403, 'FORBIDDEN');
      await staff.fails(staff.delete(`/attachments/${a.id}`), 403, 'FORBIDDEN');
    }
    await viewer.fails(upload(viewer, 'delivery_challan', challanId, 'v.pdf', pdf('viewer challan')), 403, 'FORBIDDEN');
    await viewer.fails(upload(viewer, 'purchase_return', returnId, 'v.pdf', pdf('viewer return')), 403, 'FORBIDDEN');
  });

  it('hides them from other organisations (404)', async () => {
    for (const [entityType, entityId] of [['delivery_challan', challanId], ['purchase_return', returnId]] as const) {
      const file = (await admin.ok<Attachment[]>(admin.get(`/attachments?entityType=${entityType}&entityId=${entityId}`)))[0];
      expect(file).toBeDefined();
      await beta.fails(beta.get(`/attachments/${file?.id ?? ''}`), 404, 'RESOURCE_NOT_FOUND');
      await beta.fails(beta.get(`/attachments/${file?.id ?? ''}/download`), 404, 'RESOURCE_NOT_FOUND');
      await beta.fails(beta.delete(`/attachments/${file?.id ?? ''}`), 404, 'RESOURCE_NOT_FOUND');
      await beta.fails(beta.get(`/attachments?entityType=${entityType}&entityId=${entityId}`), 404, 'RESOURCE_NOT_FOUND');
      await beta.fails(upload(beta, entityType, entityId, 'x.pdf', pdf('x')), 404, 'RESOURCE_NOT_FOUND');
    }
  });

  it('deleting a draft challan or purchase return removes its files', async () => {
    const challan = await newChallan();
    const ret = await newReturn('PS-RET-2');
    const files = [
      await admin.ok<Attachment>(upload(admin, 'delivery_challan', challan, 'draft-challan.pdf', pdf('draft challan')), 201),
      await admin.ok<Attachment>(upload(admin, 'purchase_return', ret, 'draft-return.pdf', pdf('draft return')), 201),
    ];
    expect((await admin.delete(`/delivery-challans/${challan}`)).status).toBe(204);
    expect((await admin.delete(`/purchase-returns/${ret}`)).status).toBe(204);
    for (const a of files) await admin.fails(admin.get(`/attachments/${a.id}`), 404, 'RESOURCE_NOT_FOUND');
    const db = await rt.tenants.get(orgId);
    const audit = await db.auditLog.findMany({ where: { action: 'attachment.removed', entityId: { in: [challan, ret] } } });
    expect(audit.map((r) => (r.metadata as { reason?: string }).reason)).toEqual(['record_deleted', 'record_deleted']);
  });
});
