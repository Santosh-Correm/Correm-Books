import type { Request, Response } from 'express';
import { badRequest } from '../../../common/errors/app-error.js';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { toCsv } from '../../../common/utils/csv.js';
import type { z } from '../../../openapi/zod.js';
import { GST_STATES } from '../domain/gst-identifiers.js';
import { stringifyExact } from '../domain/gst-json.js';
import { B2B_INVOICE_TYPE_LABELS, type Gstr1Data } from '../domain/gstr1.js';
import type { GstReturnService } from '../services/gst-return.service.js';
import type { FilingBody, Gstr1ExportQuery, Gstr3bExportQuery, ReturnPeriodQuery, ReturnsOverviewQuery } from '../validators/gst-return.schema.js';

type Cell = string | number | null;

/** CSV with a header row even when there are no rows. */
function csv(headers: readonly string[], rows: readonly Cell[][]): string {
  if (rows.length === 0) return `${headers.join(',')}\r\n`;
  return toCsv(rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? null]))));
}

const pos = (code: string) => `${code}-${GST_STATES[code]?.name ?? 'Unknown'}`;
const supply = (s: string) => (s === 'inter_state' ? 'Inter-state' : 'Intra-state');
const TAX_HEADERS = ['Taxable value', 'IGST', 'CGST', 'SGST', 'Cess'] as const;
const taxes = (r: { taxable: string; igst: string; cgst: string; sgst: string; cess: string }): Cell[] => [r.taxable, r.igst, r.cgst, r.sgst, r.cess];

/** One GSTR-1 section as CSV (headers, rows). */
export function gstr1SectionCsv(d: Gstr1Data, section: string): string {
  switch (section) {
    case 'b2b':
      return csv(['GSTIN of recipient', 'Receiver name', 'Invoice number', 'Invoice date', 'Invoice value', 'Place of supply', 'Reverse charge', 'Invoice type', 'Rate', ...TAX_HEADERS], d.b2b.rows.map((r) => [r.gstin, r.customerName, r.number, r.date, r.value, pos(r.placeOfSupply), r.reverseCharge ? 'Y' : 'N', B2B_INVOICE_TYPE_LABELS[r.invoiceType], r.rate, ...taxes(r)]));
    case 'b2cl':
      return csv(['Invoice number', 'Invoice date', 'Receiver name', 'Invoice value', 'Place of supply', 'Rate', ...TAX_HEADERS], d.b2cl.rows.map((r) => [r.number, r.date, r.customerName, r.value, pos(r.placeOfSupply), r.rate, ...taxes(r)]));
    case 'b2cs':
      return csv(['Type', 'Place of supply', 'Supply type', 'Rate', ...TAX_HEADERS], d.b2cs.rows.map((r) => ['OE', pos(r.placeOfSupply), supply(r.supplyType), r.rate, ...taxes(r)]));
    case 'exp':
      return csv(['Export type', 'Invoice number', 'Invoice date', 'Receiver name', 'Invoice value', 'Rate', ...TAX_HEADERS], d.exp.rows.map((r) => [r.exportType, r.number, r.date, r.customerName, r.value, r.rate, ...taxes(r)]));
    case 'cdnr':
      return csv(['GSTIN of recipient', 'Receiver name', 'Note number', 'Note date', 'Note type', 'Place of supply', 'Reverse charge', 'Note supply type', 'Note value', 'Original invoice', 'Original invoice date', 'Rate', ...TAX_HEADERS], d.cdnr.rows.map((r) => [r.gstin, r.customerName, r.number, r.date, r.noteType, pos(r.placeOfSupply), 'N', B2B_INVOICE_TYPE_LABELS[r.invoiceType], r.value, r.originalInvoiceNumber, r.originalInvoiceDate, r.rate, ...taxes(r)]));
    case 'cdnur':
      return csv(['UR type', 'Note number', 'Note date', 'Note type', 'Receiver name', 'Place of supply', 'Note value', 'Original invoice', 'Original invoice date', 'Rate', ...TAX_HEADERS], d.cdnur.rows.map((r) => [r.urType, r.number, r.date, r.noteType, r.customerName, pos(r.placeOfSupply), r.value, r.originalInvoiceNumber, r.originalInvoiceDate, r.rate, ...taxes(r)]));
    case 'nil':
      return csv(['Description', 'Nil rated supplies', 'Exempted (other than nil rated/non-GST supply)', 'Non-GST supplies'], d.nil.rows.map((r) => [r.label, r.nilRated, r.exempt, r.nonGst]));
    case 'hsn':
      return csv(['Table', 'HSN/SAC', 'Description', 'UQC', 'Total quantity', 'Rate', 'Total value', ...TAX_HEADERS], [
        ...d.hsn.b2b.map((r): Cell[] => ['B2B', r.hsnSac, r.description, r.uqc, r.quantity, r.rate, r.totalValue, ...taxes(r)]),
        ...d.hsn.b2c.map((r): Cell[] => ['B2C', r.hsnSac, r.description, r.uqc, r.quantity, r.rate, r.totalValue, ...taxes(r)]),
      ]);
    case 'docs':
      return csv(['Nature of document', 'Series', 'Sr. No. from', 'Sr. No. to', 'Total number', 'Cancelled', 'Net issued'], d.documentsIssued.map((r) => [r.natureLabel, r.series, r.from, r.to, r.total, r.cancelled, r.net]));
    default:
      throw badRequest(`Unknown GSTR-1 section "${section}".`);
  }
}

/** HTTP layer of GST returns (GSTR-1, GSTR-3B, filing records). */
export class GstReturnController {
  constructor(private readonly returns: GstReturnService) {}

  async overview(req: Request, q: z.output<typeof ReturnsOverviewQuery>): Promise<EndpointResult> {
    return { data: await this.returns.overview(contextOf(req), q.fy) };
  }

  async gstr1(req: Request, q: z.output<typeof ReturnPeriodQuery>): Promise<EndpointResult> {
    return { data: await this.returns.gstr1(contextOf(req), q.from, q.to) };
  }

  async gstr3b(req: Request, q: z.output<typeof ReturnPeriodQuery>): Promise<EndpointResult> {
    return { data: await this.returns.gstr3b(contextOf(req), q.from, q.to) };
  }

  async gstr1Export(req: Request, res: Response, q: z.output<typeof Gstr1ExportQuery>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    if (q.format === 'json') {
      const file = await this.returns.gstr1OfflineFile(ctx, q.from, q.to);
      res
        .status(200)
        .type('application/json; charset=utf-8')
        .attachment(`GSTR1_DRAFT_${file.gstin}_${file.period.fp}.json`)
        .send(stringifyExact(file.json));
      return undefined;
    }
    if (!q.section) throw badRequest('Choose the section to download as CSV (section=b2b, b2cl, b2cs, exp, cdnr, cdnur, nil, hsn or docs).');
    const r = await this.returns.gstr1(ctx, q.from, q.to);
    res.status(200).type('text/csv; charset=utf-8').attachment(`GSTR1_${r.period.fp}_${q.section}.csv`).send(gstr1SectionCsv(r, q.section));
    return undefined;
  }

  async gstr3bExport(req: Request, res: Response, q: z.output<typeof Gstr3bExportQuery>): Promise<EndpointResult> {
    const r = await this.returns.gstr3b(contextOf(req), q.from, q.to);
    const rows: Cell[][] = [
      ...r.outward.map((o): Cell[] => ['3.1', o.label, o.taxable, o.igst, o.cgst, o.sgst, o.cess]),
      ...r.interState.unregistered.map((s): Cell[] => ['3.2', `Unregistered persons — ${pos(s.placeOfSupply)}`, s.taxable, s.igst, null, null, null]),
      ...r.interState.composition.map((s): Cell[] => ['3.2', `Composition taxable persons — ${pos(s.placeOfSupply)}`, s.taxable, s.igst, null, null, null]),
      ...r.itc.available.map((i): Cell[] => ['4(A)', i.label, null, i.igst, i.cgst, i.sgst, i.cess]),
      ...r.itc.reversed.map((i): Cell[] => ['4(B)', i.label, null, i.igst, i.cgst, i.sgst, i.cess]),
      ['4(C)', 'Net ITC available (A) − (B)', null, r.itc.net.igst, r.itc.net.cgst, r.itc.net.sgst, r.itc.net.cess],
      ...r.itc.ineligible.map((i): Cell[] => ['4(D)', i.label, null, i.igst, i.cgst, i.sgst, i.cess]),
      ...r.exemptInward.map((e): Cell[] => ['5', `${e.label} — inter-state`, e.interState, null, null, null, null]),
      ...r.exemptInward.map((e): Cell[] => ['5', `${e.label} — intra-state`, e.intraState, null, null, null, null]),
    ];
    res.status(200).type('text/csv; charset=utf-8').attachment(`GSTR3B_${r.period.fp}.csv`).send(csv(['Table', 'Description', 'Taxable value', 'IGST', 'CGST', 'SGST', 'Cess'], rows));
    return undefined;
  }

  async recordFiling(req: Request, body: z.output<typeof FilingBody>): Promise<EndpointResult> {
    return { data: await this.returns.recordFiling(contextOf(req), body) };
  }

  async undoFiling(req: Request, id: string): Promise<EndpointResult> {
    await this.returns.undoFiling(contextOf(req), id);
    return undefined;
  }
}
