import { dec, toAmountString } from '../../../common/money/money.js';
import { gstr1Date } from './return-periods.js';
import type { Gstr1Data, TaxAmounts } from './gstr1.js';

/**
 * JSON files for the government tools. Amounts are decimal strings in
 * CORREM BOOKS; the files need JSON numbers. To keep them exact they are
 * written as number literals straight from the decimal strings (never through
 * a JavaScript number).
 */
export class JsonNumber {
  constructor(readonly literal: string) {
    if (!/^-?(0|[1-9]\d*)(\.\d+)?$/.test(literal)) throw new Error(`not a JSON number: ${literal}`);
  }
}

/** A decimal string as an exact JSON number: money with 2 decimals, other values as given (trailing zeros dropped). */
export const num = (value: string, scale?: number): JsonNumber => new JsonNumber(scale === undefined ? dec(value).toString() : toAmountString(dec(value), scale));
export const amt = (value: string): JsonNumber => num(value, 2);

/** JSON.stringify that writes JsonNumber values as number literals. */
export function stringifyExact(value: unknown, indent = 2): string {
  const pad = (depth: number) => (indent > 0 ? `\n${' '.repeat(indent * depth)}` : '');
  const walk = (v: unknown, depth: number): string => {
    if (v instanceof JsonNumber) return v.literal;
    if (v === null || v === undefined) return 'null';
    if (Array.isArray(v)) {
      if (v.length === 0) return '[]';
      return `[${v.map((x) => `${pad(depth + 1)}${walk(x, depth + 1)}`).join(',')}${pad(depth)}]`;
    }
    if (typeof v === 'object') {
      const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
      if (entries.length === 0) return '{}';
      return `{${entries.map(([k, x]) => `${pad(depth + 1)}${JSON.stringify(k)}:${indent > 0 ? ' ' : ''}${walk(x, depth + 1)}`).join(',')}${pad(depth)}}`;
    }
    if (typeof v === 'number') throw new Error('plain numbers are not written to GST files; use num()');
    return JSON.stringify(v);
  };
  return walk(value, 0);
}

const itemDetail = (r: TaxAmounts & { rate: string }, components: 'all' | 'igst') => ({
  txval: amt(r.taxable),
  rt: num(r.rate),
  iamt: amt(r.igst),
  ...(components === 'all' ? { camt: amt(r.cgst), samt: amt(r.sgst) } : {}),
  csamt: amt(r.cess),
});

/** Groups rows (one per document and rate) into documents, keeping order. */
function byDocument<T extends { documentId: string }>(rows: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const r of rows) groups.set(r.documentId, [...(groups.get(r.documentId) ?? []), r]);
  return [...groups.values()];
}

function byKey<T>(items: readonly T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const i of items) m.set(key(i), [...(m.get(key(i)) ?? []), i]);
  return m;
}

/**
 * GSTR-1 in the shape of the GST offline tool's JSON (gstin, fp, b2b, b2cl,
 * b2cs, cdnr, cdnur, exp, nil, hsn, doc_issue). It is a draft: it must be
 * imported into and validated by the offline tool (or the portal) before
 * filing; CORREM BOOKS does not upload it anywhere.
 */
export function gstr1OfflineJson(d: Gstr1Data, gstin: string, fp: string) {
  const items = (rows: readonly (TaxAmounts & { rate: string })[], components: 'all' | 'igst') => rows.map((r, i) => ({ num: num(String(i + 1)), itm_det: itemDetail(r, components) }));
  return {
    gstin,
    fp,
    b2b: [...byKey(byDocument(d.b2b.rows), (rows) => rows[0]?.gstin ?? '').entries()].map(([ctin, docs]) => ({
      ctin,
      inv: docs.map((rows) => {
        const f = rows[0];
        if (!f) throw new Error('empty document group');
        return { inum: f.number, idt: gstr1Date(f.date), val: amt(f.value), pos: f.placeOfSupply, rchrg: f.reverseCharge ? 'Y' : 'N', inv_typ: f.invoiceType, itms: items(rows, 'all') };
      }),
    })),
    b2cl: [...byKey(byDocument(d.b2cl.rows), (rows) => rows[0]?.placeOfSupply ?? '').entries()].map(([pos, docs]) => ({
      pos,
      inv: docs.map((rows) => {
        const f = rows[0];
        if (!f) throw new Error('empty document group');
        return { inum: f.number, idt: gstr1Date(f.date), val: amt(f.value), itms: items(rows, 'igst') };
      }),
    })),
    b2cs: d.b2cs.rows.map((r) => ({
      sply_ty: r.supplyType === 'inter_state' ? 'INTER' : 'INTRA',
      pos: r.placeOfSupply,
      typ: 'OE',
      txval: amt(r.taxable),
      rt: num(r.rate),
      ...(r.supplyType === 'inter_state' ? { iamt: amt(r.igst) } : { camt: amt(r.cgst), samt: amt(r.sgst) }),
      csamt: amt(r.cess),
    })),
    cdnr: [...byKey(byDocument(d.cdnr.rows), (rows) => rows[0]?.gstin ?? '').entries()].map(([ctin, notes]) => ({
      ctin,
      nt: notes.map((rows) => {
        const f = rows[0];
        if (!f) throw new Error('empty document group');
        return { ntty: f.noteType, nt_num: f.number, nt_dt: gstr1Date(f.date), val: amt(f.value), pos: f.placeOfSupply, rchrg: 'N', inv_typ: f.invoiceType, itms: items(rows, 'all') };
      }),
    })),
    cdnur: byDocument(d.cdnur.rows).map((rows) => {
      const f = rows[0];
      if (!f) throw new Error('empty document group');
      return { typ: f.urType, ntty: f.noteType, nt_num: f.number, nt_dt: gstr1Date(f.date), val: amt(f.value), ...(f.urType === 'B2CL' ? { pos: f.placeOfSupply } : {}), itms: items(rows, 'igst') };
    }),
    exp: [...byKey(byDocument(d.exp.rows), (rows) => rows[0]?.exportType ?? 'WOPAY').entries()].map(([exp_typ, docs]) => ({
      exp_typ,
      inv: docs.map((rows) => {
        const f = rows[0];
        if (!f) throw new Error('empty document group');
        return { inum: f.number, idt: gstr1Date(f.date), val: amt(f.value), itms: rows.map((r) => ({ txval: amt(r.taxable), rt: num(r.rate), iamt: amt(r.igst), csamt: amt(r.cess) })) };
      }),
    })),
    nil: { inv: d.nil.rows.map((r) => ({ sply_ty: r.supplyType, nil_amt: amt(r.nilRated), expt_amt: amt(r.exempt), ngsup_amt: amt(r.nonGst) })) },
    hsn: {
      hsn_b2b: d.hsn.b2b.map((r, i) => ({ num: num(String(i + 1)), hsn_sc: r.hsnSac, desc: r.description.slice(0, 30), uqc: r.uqc, qty: num(r.quantity), rt: num(r.rate), txval: amt(r.taxable), iamt: amt(r.igst), camt: amt(r.cgst), samt: amt(r.sgst), csamt: amt(r.cess) })),
      hsn_b2c: d.hsn.b2c.map((r, i) => ({ num: num(String(i + 1)), hsn_sc: r.hsnSac, desc: r.description.slice(0, 30), uqc: r.uqc, qty: num(r.quantity), rt: num(r.rate), txval: amt(r.taxable), iamt: amt(r.igst), camt: amt(r.cgst), samt: amt(r.sgst), csamt: amt(r.cess) })),
    },
    doc_issue: {
      doc_det: (['invoices', 'credit_notes'] as const)
        .map((nature) => ({ nature, rows: d.documentsIssued.filter((r) => r.nature === nature) }))
        .filter((g) => g.rows.length > 0)
        .map((g) => ({
          doc_num: num(g.nature === 'invoices' ? '1' : '5'),
          doc_typ: g.nature === 'invoices' ? 'Invoices for outward supply' : 'Credit Note',
          docs: g.rows.map((r, i) => ({ num: num(String(i + 1)), from: r.from, to: r.to, totnum: num(String(r.total)), cancel: num(String(r.cancelled)), net_issue: num(String(r.net)) })),
        })),
    },
  };
}
