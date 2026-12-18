import { businessRule, conflict, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import type { ServiceContext, TxContext } from '../../../common/http/context.js';
import { fromDbDate, money, plain, plainOrNull, toDbDate, todayIst, type DecimalLike } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import type { TenantDb } from '../../../database/prisma-client.js';
import type { GstReturnFiling, GstReturnType, OrgSettings, Prisma, TaxKind } from '../../../generated/tenant/client.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { normaliseArn } from '../domain/gst-references.js';
import { gstr1OfflineJson } from '../domain/gst-json.js';
import { b2clLimitOn, B2CL_INVOICE_LIMIT, buildGstr1, gstr1Snapshot, type Gstr1Data, type ReturnDocument, type ReturnLine, type ReturnWarning } from '../domain/gstr1.js';
import { buildGstr3b, gstr3bSnapshot, type Gstr3bData, type PurchaseDocument } from '../domain/gstr3b.js';
import { gstFinancialYearOf, parseReturnPeriod, periodsOfFinancialYear, type ReturnPeriod } from '../domain/return-periods.js';
import { isServiceCode } from '../domain/uqc.js';
import { GstReturnRepository, type ReturnCreditNoteRow, type ReturnInvoiceRow } from '../repositories/gst-return.repository.js';

registerUniqueConstraint('gst_return_filings_period_key', 'A filing is already recorded for this return and period.', 'from');

/** Says what the figures are, everywhere they are shown or downloaded. */
export const RETURN_NOTE =
  'Prepared by CORREM BOOKS from approved documents in your books. It is not connected to the GST portal: review the figures, file the return on the GST portal (or through your tax practitioner) and then record the filing here.';

const SECTION_LABELS: Record<string, string> = {
  b2b: 'B2B', b2cl: 'B2CL', b2cs: 'B2CS', exp: 'Exports', cdnr: 'Credit notes (registered)', cdnur: 'Credit notes (unregistered)',
  nil: 'Nil rated, exempt and non-GST', hsn: 'HSN summary', documentsIssued: 'Documents issued', liability: 'Tax liability',
  outward: '3.1 Outward and reverse-charge supplies', interState: '3.2 Inter-state supplies', itc: '4 Input tax credit', exemptInward: '5 Exempt, nil-rated and non-GST inward supplies',
};

/** JSON with object keys sorted, so a snapshot read back from the database compares equal. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Sections whose figures differ between the stored snapshot and the current return. */
export function changedSections(stored: unknown, current: Record<string, unknown>): string[] {
  const figures = (stored as { figures?: Record<string, unknown> } | null)?.figures ?? {};
  const keys = new Set([...Object.keys(figures), ...Object.keys(current)]);
  return [...keys].filter((k) => canonical(figures[k]) !== canonical(current[k])).map((k) => SECTION_LABELS[k] ?? k);
}

export interface FilingView {
  id: string;
  returnType: GstReturnType;
  periodStart: string;
  periodEnd: string;
  arn: string | null;
  filedOn: string;
  notes: string | null;
  recordedBy: string;
  recordedAt: string;
  enteredManually: true;
  verifiedWithGstPortal: false;
}

export const toFilingView = (f: GstReturnFiling): FilingView => ({
  id: f.id,
  returnType: f.returnType,
  periodStart: fromDbDate(f.periodStart),
  periodEnd: fromDbDate(f.periodEnd),
  arn: f.arn,
  filedOn: fromDbDate(f.filedOn),
  notes: f.notes,
  recordedBy: f.recordedBy,
  recordedAt: f.createdAt.toISOString(),
  enteredManually: true,
  verifiedWithGstPortal: false,
});

interface SalesLineRow {
  description: string;
  hsnSac: string | null;
  quantity: DecimalLike;
  unit: string | null;
  taxRatePercent: DecimalLike | null;
  taxableAmount: DecimalLike;
  cgstAmount: DecimalLike;
  sgstAmount: DecimalLike;
  igstAmount: DecimalLike;
  taxRate: { kind: TaxKind } | null;
  item: { itemType: string } | null;
}

function toReturnLine(l: SalesLineRow): ReturnLine {
  return {
    description: l.description,
    hsnSac: l.hsnSac,
    quantity: plain(l.quantity),
    unit: l.unit,
    kind: l.taxRate?.kind ?? null,
    ratePercent: plainOrNull(l.taxRatePercent),
    isService: l.item ? l.item.itemType === 'service' : isServiceCode(l.hsnSac),
    taxable: money(l.taxableAmount),
    cgst: money(l.cgstAmount),
    sgst: money(l.sgstAmount),
    igst: money(l.igstAmount),
  };
}

const invoiceDoc = (i: ReturnInvoiceRow): ReturnDocument => ({
  type: 'invoice', id: i.id, number: i.invoiceNumber, date: fromDbDate(i.invoiceDate), customerName: i.customer.displayName,
  gstTreatment: i.gstTreatment, customerGstin: i.customerGstin, placeOfSupply: i.placeOfSupply, supplyType: i.supplyType, total: money(i.total),
  lines: i.lines.map(toReturnLine),
});

const creditNoteDoc = (n: ReturnCreditNoteRow): ReturnDocument => ({
  type: 'credit_note', id: n.id, number: n.creditNoteNumber, date: fromDbDate(n.creditNoteDate), customerName: n.customer.displayName,
  gstTreatment: n.gstTreatment, customerGstin: n.customerGstin, placeOfSupply: n.placeOfSupply, supplyType: n.supplyType, total: money(n.total),
  original: n.invoice ? { number: n.invoice.invoiceNumber, date: fromDbDate(n.invoice.invoiceDate), total: money(n.invoice.total), supplyType: n.invoice.supplyType } : null,
  lines: n.lines.map(toReturnLine),
});

function registrationWarnings(s: OrgSettings): ReturnWarning[] {
  const w: ReturnWarning[] = [];
  if (!s.gstRegistered) w.push({ code: 'not_registered', message: 'The organisation is not registered under GST in Settings. GST returns are filed only by registered businesses.' });
  else if (s.compositionScheme) w.push({ code: 'composition_scheme', message: 'The organisation is under the composition scheme: composition taxpayers file CMP-08 and GSTR-4, not GSTR-1 and GSTR-3B.' });
  if (s.gstRegistered && !s.gstin) w.push({ code: 'gstin_missing_org', message: 'Your GSTIN is not set in Settings → Organisation.' });
  return w;
}

export type PeriodStatus = 'upcoming' | 'current' | 'ended';

/**
 * Module 8 — GST returns. GSTR-1 and GSTR-3B are prepared from approved
 * documents of a return period (never stored as such); a filing record is the
 * user's statement that they filed on the GST portal, with the figures prepared
 * at that moment kept for comparison. Nothing is ever sent to the GST portal.
 */
export class GstReturnService {
  constructor(private readonly repo = new GstReturnRepository()) {}

  /** The return period from..to: a whole month or GST quarter. */
  period(from: string, to: string): ReturnPeriod {
    const p = parseReturnPeriod(from, to);
    if (!p) throw businessRule('return_period_invalid', 'A return period is one calendar month, or one GST quarter (April–June, July–September, October–December, January–March).');
    return p;
  }

  /** Return periods of a GST financial year (April–March) with their filing records. */
  async overview(ctx: ServiceContext, fyStartYear?: number) {
    const settings = await settingsService.get(ctx.db, ctx.organisationId);
    const today = todayIst();
    const year = fyStartYear ?? gstFinancialYearOf(today);
    const fyFrom = `${String(year)}-04-01`;
    const fyTo = `${String(year + 1)}-03-31`;
    const filings = await this.repo.filings(ctx.db, ctx.organisationId, toDbDate(fyFrom), toDbDate(fyTo));
    const periods = periodsOfFinancialYear(year, settings.gstFilingFrequency);
    // Filing records made under another frequency (changed during the year) are listed too.
    for (const f of filings) {
      const from = fromDbDate(f.periodStart);
      const to = fromDbDate(f.periodEnd);
      if (!periods.some((p) => p.from === from && p.to === to)) {
        const p = parseReturnPeriod(from, to);
        if (p) periods.push(p);
      }
    }
    periods.sort((a, b) => a.from.localeCompare(b.from) || b.to.localeCompare(a.to));
    const status = (p: ReturnPeriod): PeriodStatus => (today < p.from ? 'upcoming' : today > p.to ? 'ended' : 'current');
    const filingOf = (type: GstReturnType, p: ReturnPeriod) => {
      const f = filings.find((x) => x.returnType === type && fromDbDate(x.periodStart) === p.from && fromDbDate(x.periodEnd) === p.to);
      return f ? toFilingView(f) : null;
    };
    return {
      financialYear: { startYear: year, label: `${String(year)}-${String((year + 1) % 100).padStart(2, '0')}`, from: fyFrom, to: fyTo },
      frequency: settings.gstFilingFrequency,
      registration: { gstRegistered: settings.gstRegistered, compositionScheme: settings.compositionScheme, gstin: settings.gstin },
      periods: periods.map((p) => ({ ...p, status: status(p), gstr1: filingOf('gstr1', p), gstr3b: filingOf('gstr3b', p) })),
      note: RETURN_NOTE,
    };
  }

  /** GSTR-1 for a period, with the filing record (if any) and what changed since it was recorded. */
  async gstr1(ctx: ServiceContext | TxContext, from: string, to: string) {
    const period = this.period(from, to);
    const settings = await settingsService.get(ctx.db, ctx.organisationId);
    const data = await this.prepareGstr1(ctx.db, ctx.organisationId, period);
    const filing = await this.repo.filing(ctx.db, ctx.organisationId, 'gstr1', toDbDate(period.from));
    return this.response('gstr1', period, settings, data, gstr1Snapshot(data), filing, { b2clLimit: b2clLimitOn(period.to), b2clLimitCurrent: B2CL_INVOICE_LIMIT });
  }

  async gstr3b(ctx: ServiceContext | TxContext, from: string, to: string) {
    const period = this.period(from, to);
    const settings = await settingsService.get(ctx.db, ctx.organisationId);
    const data = await this.prepareGstr3b(ctx.db, ctx.organisationId, period, settings);
    const filing = await this.repo.filing(ctx.db, ctx.organisationId, 'gstr3b', toDbDate(period.from));
    return this.response('gstr3b', period, settings, data, gstr3bSnapshot(data), filing, {});
  }

  /** GSTR-1 in the offline tool's JSON shape (a draft for the offline tool; never uploaded by CORREM BOOKS). */
  async gstr1OfflineFile(ctx: ServiceContext, from: string, to: string) {
    const period = this.period(from, to);
    const settings = await settingsService.get(ctx.db, ctx.organisationId);
    if (!settings.gstRegistered || !settings.gstin) throw businessRule('gst_not_registered', 'Set your GST registration and GSTIN in Settings before downloading a GSTR-1 file.');
    const data = await this.prepareGstr1(ctx.db, ctx.organisationId, period);
    return { period, gstin: settings.gstin, data, json: gstr1OfflineJson(data, settings.gstin, period.fp) };
  }

  /** Records that the user filed the return on the GST portal (as they tell us). */
  async recordFiling(ctx: ServiceContext, input: { returnType: GstReturnType; from: string; to: string; filedOn: string; arn?: string | null | undefined; notes?: string | null | undefined }) {
    const period = this.period(input.from, input.to);
    const today = todayIst();
    if (input.filedOn > today) throw businessRule('filed_on_future', 'The filing date cannot be in the future.');
    if (input.filedOn < period.to) throw businessRule('filed_on_before_period_end', `A return for ${period.label} can only be filed after the period ends (${period.to}).`);
    let arn: string | null = null;
    if (input.arn !== undefined && input.arn !== null && input.arn.trim() !== '') {
      arn = normaliseArn(input.arn);
      if (!arn) throw businessRule('arn_invalid', 'The ARN (acknowledgement reference number) has 15 letters and digits, as shown on the GST portal.');
    }
    return inTransaction(ctx.db, async (tx) => {
      const settings = await settingsService.get(tx, ctx.organisationId);
      if (!settings.gstRegistered) throw businessRule('gst_not_registered', 'Turn on GST registration in Settings before recording a filed return.');
      // Approvals and voids of documents wait while the figures are taken, and see the record afterwards.
      await this.repo.lockFilings(tx, 'exclusive');
      const overlapping = await this.repo.filingOverlapping(tx, ctx.organisationId, input.returnType, toDbDate(period.from), toDbDate(period.to));
      if (overlapping) {
        throw conflict(`A ${input.returnType === 'gstr1' ? 'GSTR-1' : 'GSTR-3B'} filing is already recorded for ${fromDbDate(overlapping.periodStart)} to ${fromDbDate(overlapping.periodEnd)}, which overlaps this period.`);
      }
      const figures =
        input.returnType === 'gstr1'
          ? gstr1Snapshot(await this.prepareGstr1(tx, ctx.organisationId, period))
          : gstr3bSnapshot(await this.prepareGstr3b(tx, ctx.organisationId, period, settings));
      const filing = await this.repo.createFiling(tx, {
        organisationId: ctx.organisationId,
        returnType: input.returnType,
        periodStart: toDbDate(period.from),
        periodEnd: toDbDate(period.to),
        arn,
        filedOn: toDbDate(input.filedOn),
        summary: JSON.parse(JSON.stringify({ schema: 1, preparedAt: new Date().toISOString(), figures })) as Prisma.InputJsonObject,
        notes: input.notes?.trim() ? input.notes.trim() : null,
        recordedBy: ctx.actor.name ?? ctx.actor.userId ?? 'Unknown user',
      });
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'gst_return.filing_recorded',
        entityType: 'gst_return_filing',
        entityId: filing.id,
        metadata: { returnType: input.returnType, periodStart: period.from, periodEnd: period.to, filedOn: input.filedOn, arn, enteredManually: true },
      });
      return toFilingView(filing);
    });
  }

  /** Deletes a filing record entered by mistake (audited with what it said). */
  async undoFiling(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      await this.repo.lockFilings(tx, 'exclusive');
      const filing = await this.repo.findFiling(tx, ctx.organisationId, id);
      if (!filing) throw notFound('Filing record');
      await this.repo.deleteFiling(tx, ctx.organisationId, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'gst_return.filing_undone',
        entityType: 'gst_return_filing',
        entityId: id,
        metadata: { returnType: filing.returnType, periodStart: fromDbDate(filing.periodStart), periodEnd: fromDbDate(filing.periodEnd), filedOn: fromDbDate(filing.filedOn), arn: filing.arn, recordedBy: filing.recordedBy },
      });
    });
  }

  /**
   * Refuses approving or voiding an invoice or credit note dated in a period
   * with a recorded GSTR-1 filing (called inside the document's transaction).
   */
  async assertPeriodOpen(ctx: TxContext, date: string, what: string): Promise<void> {
    await this.repo.lockFilings(ctx.db, 'shared');
    const d = toDbDate(date);
    const filing = await this.repo.filingOverlapping(ctx.db, ctx.organisationId, 'gstr1', d, d);
    if (filing) {
      const p = parseReturnPeriod(fromDbDate(filing.periodStart), fromDbDate(filing.periodEnd));
      const label = p?.label ?? `${fromDbDate(filing.periodStart)} to ${fromDbDate(filing.periodEnd)}`;
      throw businessRule(
        'gst_period_filed',
        `GSTR-1 for ${label} is recorded as filed${filing.arn ? ` (ARN ${filing.arn})` : ''}, so ${what} dated in that period cannot be changed. Record the change in the current period, or undo the filing record under GST → Returns if it was entered by mistake.`,
        { returnType: 'gstr1', periodStart: fromDbDate(filing.periodStart), periodEnd: fromDbDate(filing.periodEnd) },
      );
    }
  }

  // ---- internals ----------------------------------------------------------------

  private async prepareGstr1(db: TenantDb, organisationId: number, period: ReturnPeriod): Promise<Gstr1Data> {
    const from = toDbDate(period.from);
    const to = toDbDate(period.to);
    // Sequential on purpose: inside a transaction all queries share one connection.
    const invoices = await this.repo.invoices(db, organisationId, from, to);
    const creditNotes = await this.repo.creditNotes(db, organisationId, from, to);
    const issued = await this.repo.issued(db, organisationId, from, to);
    const drafts = await this.repo.drafts(db, organisationId, from, to);
    return buildGstr1({ invoices: invoices.map(invoiceDoc), creditNotes: creditNotes.map(creditNoteDoc), issued, drafts });
  }

  private async prepareGstr3b(db: TenantDb, organisationId: number, period: ReturnPeriod, settings: OrgSettings): Promise<Gstr3bData> {
    const from = toDbDate(period.from);
    const to = toDbDate(period.to);
    const invoices = await this.repo.invoices(db, organisationId, from, to);
    const creditNotes = await this.repo.creditNotes(db, organisationId, from, to);
    const bills = await this.repo.bills(db, organisationId, from, to);
    const vendorCredits = await this.repo.vendorCredits(db, organisationId, from, to);
    const expenses = await this.repo.expenses(db, organisationId, from, to);
    const ledger = await this.repo.taxLedger(db, organisationId, from, to);
    const line = (l: { taxRate: { kind: TaxKind } | null; taxableAmount: DecimalLike; cgstAmount: DecimalLike; sgstAmount: DecimalLike; igstAmount: DecimalLike }) => ({
      kind: l.taxRate?.kind ?? null,
      taxable: money(l.taxableAmount),
      cgst: money(l.cgstAmount),
      sgst: money(l.sgstAmount),
      igst: money(l.igstAmount),
    });
    const purchases: PurchaseDocument[] = [
      ...bills.map((b) => ({ type: 'bill' as const, id: b.id, number: b.billNumber, date: fromDbDate(b.billDate), vendorTreatment: b.gstTreatment, reverseCharge: b.reverseCharge, supplyType: b.supplyType, lines: b.lines.map(line) })),
      ...vendorCredits.map((v) => ({ type: 'vendor_credit' as const, id: v.id, number: v.vendorCreditNumber, date: fromDbDate(v.vendorCreditDate), vendorTreatment: v.gstTreatment, reverseCharge: v.reverseCharge, supplyType: v.supplyType, lines: v.lines.map(line) })),
      ...expenses.map((e) => ({ type: 'expense' as const, id: e.id, number: e.expenseNumber, date: fromDbDate(e.expenseDate), vendorTreatment: e.vendor?.gstTreatment ?? null, reverseCharge: false, supplyType: e.supplyType, lines: e.lines.map(line) })),
    ];
    return buildGstr3b({
      invoices: invoices.map(invoiceDoc),
      creditNotes: creditNotes.map(creditNoteDoc),
      purchases,
      ledger: ledger.map((r) => ({ systemKey: r.systemKey, component: r.component, debit: money(r.debit), credit: money(r.credit) })),
      itcClaimable: settings.gstRegistered && !settings.compositionScheme,
    });
  }

  private response<T extends { warnings: ReturnWarning[] }, E extends Record<string, unknown>>(
    returnType: GstReturnType,
    period: ReturnPeriod,
    settings: OrgSettings,
    data: T,
    figures: Record<string, unknown>,
    filing: GstReturnFiling | null,
    extra: E,
  ) {
    const changes = filing ? changedSections(filing.summary, figures) : [];
    return {
      returnType,
      period,
      gstin: settings.gstin,
      legalName: settings.legalName,
      ...extra,
      ...data,
      warnings: [...registrationWarnings(settings), ...data.warnings],
      filing: filing ? { ...toFilingView(filing), changedSinceFiled: changes.length > 0, changedSections: changes } : null,
      preparedAt: new Date().toISOString(),
      note: RETURN_NOTE,
    };
  }
}

export const gstReturnService = new GstReturnService();
