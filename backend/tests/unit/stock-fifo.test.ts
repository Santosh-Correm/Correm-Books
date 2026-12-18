import { describe, expect, it } from 'vitest';
import { Decimal } from '../../src/common/money/money.js';
import {
  firstShortfall,
  quantitiesAsOf,
  replayFifo,
  sortMovements,
  StockReplayError,
  type MovementKind,
  type ReplayMovement,
} from '../../src/modules/inventory/domain/fifo.js';

const d = (v: string) => new Decimal(v);
let seq = 0;
const mv = (id: string, date: string, kind: MovementKind, quantity: string, value = '0', extra: Partial<ReplayMovement> = {}): ReplayMovement => ({
  id,
  date,
  kind,
  quantity: d(quantity),
  value: d(value),
  seq: String(++seq).padStart(6, '0'),
  warehouseId: 'W1',
  ...extra,
});
const valueOf = (r: ReturnType<typeof replayFifo>, id: string) => r.values.get(id)?.toFixed(2);

describe('FIFO replay', () => {
  it('values a sale from a single purchase layer and keeps the rest on hand', () => {
    const r = replayFifo([mv('b1', '2026-04-01', 'in', '10', '1000.00'), mv('i1', '2026-04-05', 'out', '-4')]);
    expect(valueOf(r, 'b1')).toBe('1000.00');
    expect(valueOf(r, 'i1')).toBe('-400.00');
    expect(r.quantity.toString()).toBe('6');
    expect(r.value.toFixed(2)).toBe('600.00');
  });

  it('consumes the oldest layers first across several purchases', () => {
    const r = replayFifo([
      mv('b1', '2026-04-01', 'in', '5', '500.00'),
      mv('b2', '2026-04-02', 'in', '5', '600.00'),
      mv('b3', '2026-04-03', 'in', '5', '700.00'),
      mv('i1', '2026-04-10', 'out', '-7'),
      mv('i2', '2026-04-11', 'out', '-5'),
    ]);
    expect(valueOf(r, 'i1')).toBe('-740.00'); // 5 × 100 + 2 × 120
    expect(valueOf(r, 'i2')).toBe('-640.00'); // 3 × 120 + 2 × 140
    expect(r.layers.map((l) => [l.movementId, l.quantity.toString(), l.value.toFixed(2)])).toEqual([['b3', '3', '420.00']]);
    // The value on hand is always the sum of the movement values.
    const sum = [...r.values.values()].reduce((s, v) => s.plus(v), d('0'));
    expect(sum.toFixed(2)).toBe(r.value.toFixed(2));
  });

  it('revalues a later sale when a purchase is inserted before it (backdated)', () => {
    const base = [mv('b2', '2026-04-05', 'in', '10', '1500.00'), mv('i1', '2026-04-10', 'out', '-4')];
    expect(valueOf(replayFifo(base), 'i1')).toBe('-600.00');
    const withBackdated = [...base, mv('b1', '2026-04-01', 'in', '2', '100.00')];
    const r = replayFifo(withBackdated);
    expect(valueOf(r, 'i1')).toBe('-400.00'); // 2 × 50 + 2 × 150
    expect(valueOf(r, 'b2')).toBe('1500.00');
  });

  it('puts stock received on a day before stock going out the same day, whatever the creation order', () => {
    const sale = mv('i1', '2026-04-05', 'out', '-3');
    const bill = mv('b1', '2026-04-05', 'in', '3', '90.00');
    expect(sortMovements([sale, bill]).map((m) => m.id)).toEqual(['b1', 'i1']);
    expect(valueOf(replayFifo([sale, bill]), 'i1')).toBe('-90.00');
    expect(firstShortfall([sale, bill])).toBeNull();
  });

  it('orders by creation within a date and phase', () => {
    const a = mv('a', '2026-04-05', 'out', '-1');
    const b = mv('b', '2026-04-05', 'out', '-1');
    expect(sortMovements([b, a]).map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('spreads a value adjustment over the layers on hand by quantity', () => {
    const r = replayFifo([
      mv('b1', '2026-04-01', 'in', '10', '1000.00'),
      mv('b2', '2026-04-02', 'in', '30', '3000.00'),
      mv('v1', '2026-04-03', 'value', '0', '-400.00'),
      mv('i1', '2026-04-04', 'out', '-10'),
    ]);
    expect(valueOf(r, 'v1')).toBe('-400.00');
    expect(valueOf(r, 'i1')).toBe('-900.00'); // first layer 1000 − 100
    expect(r.value.toFixed(2)).toBe('2700.00');
  });

  it('spreads by value when spreading by quantity would take a cheap layer below zero', () => {
    const r = replayFifo([mv('b1', '2026-04-01', 'in', '10', '10.00'), mv('b2', '2026-04-02', 'in', '10', '990.00'), mv('v1', '2026-04-03', 'value', '0', '-500.00')]);
    expect(r.layers.every((l) => !l.value.isNegative())).toBe(true);
    expect(r.value.toFixed(2)).toBe('500.00');
  });

  it('refuses a value adjustment with no stock on hand, or one that takes the value below zero', () => {
    expect(() => replayFifo([mv('v1', '2026-04-03', 'value', '0', '50.00')])).toThrow(StockReplayError);
    try {
      replayFifo([mv('b1', '2026-04-01', 'in', '1', '10.00'), mv('v1', '2026-04-03', 'value', '0', '-10.01')]);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(StockReplayError);
      expect((err as StockReplayError).problem).toBe('value_below_zero');
    }
    try {
      replayFifo([mv('b1', '2026-04-05', 'in', '1', '10.00'), mv('v1', '2026-04-03', 'value', '0', '5.00')]);
      expect.unreachable();
    } catch (err) {
      expect((err as StockReplayError).problem).toBe('no_stock_for_value');
    }
  });

  it('detects stock going out that is not on hand (negative)', () => {
    try {
      replayFifo([mv('b1', '2026-04-05', 'in', '2', '20.00'), mv('i1', '2026-04-04', 'out', '-1')]);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(StockReplayError);
      expect((err as StockReplayError).problem).toBe('insufficient');
      expect((err as StockReplayError).shortBy.toString()).toBe('1');
      expect((err as StockReplayError).date).toBe('2026-04-04');
    }
  });

  it('values a customer return at the cost its sale left at, or the last cost when not linked', () => {
    const r = replayFifo([
      mv('b1', '2026-04-01', 'in', '2', '200.00'),
      mv('b2', '2026-04-02', 'in', '2', '300.00'),
      mv('i1', '2026-04-05', 'out', '-3'), // 100 + 100 + 150 = 350
      mv('c1', '2026-04-05', 'return', '3', '0', { costFrom: ['i1'] }), // same day as the sale: still after it
      mv('c2', '2026-04-06', 'return', '1'), // unlinked: last sale's unit cost
    ]);
    expect(valueOf(r, 'i1')).toBe('-350.00');
    expect(valueOf(r, 'c1')).toBe('350.00');
    expect(valueOf(r, 'c2')).toBe('116.67');
    // No sale yet: the last purchase cost; nothing at all: zero.
    expect(valueOf(replayFifo([mv('b1', '2026-04-01', 'in', '4', '100.00'), mv('c3', '2026-04-02', 'return', '2')]), 'c3')).toBe('50.00');
    expect(valueOf(replayFifo([mv('c4', '2026-04-02', 'return', '2')]), 'c4')).toBe('0.00');
  });

  it('ignores transfers in valuation', () => {
    const r = replayFifo([
      mv('b1', '2026-04-01', 'in', '5', '500.00'),
      mv('t1', '2026-04-02', 'transfer_out', '-5'),
      mv('t2', '2026-04-03', 'transfer_in', '5', '0', { warehouseId: 'W2' }),
      mv('i1', '2026-04-04', 'out', '-5', '0', { warehouseId: 'W2' }),
    ]);
    expect(r.values.has('t1')).toBe(false);
    expect(valueOf(r, 'i1')).toBe('-500.00');
  });

  it('keeps paise exact when partial layers are taken', () => {
    const r = replayFifo([mv('b1', '2026-04-01', 'in', '3', '100.00'), mv('i1', '2026-04-02', 'out', '-1'), mv('i2', '2026-04-02', 'out', '-1'), mv('i3', '2026-04-02', 'out', '-1')]);
    const outs = ['i1', 'i2', 'i3'].map((id) => r.values.get(id)?.negated() ?? d('0'));
    expect(outs.reduce((s, v) => s.plus(v), d('0')).toFixed(2)).toBe('100.00');
    expect(r.value.toFixed(2)).toBe('0.00');
  });
});

describe('never negative per warehouse', () => {
  it('finds the first date a warehouse would go below zero, counting transfers in transit', () => {
    const moves = [
      mv('b1', '2026-04-01', 'in', '5', '500.00'),
      mv('t1', '2026-04-02', 'transfer_out', '-5'),
      mv('t2', '2026-04-06', 'transfer_in', '5', '0', { warehouseId: 'W2' }),
      mv('i1', '2026-04-04', 'out', '-1', '0', { warehouseId: 'W2' }),
    ];
    const s = firstShortfall(moves);
    expect(s).toMatchObject({ movementId: 'i1', warehouseId: 'W2', date: '2026-04-04' });
    expect(s?.shortBy.toString()).toBe('1');
    // Once received, the destination can sell it.
    expect(firstShortfall([...moves.slice(0, 3), mv('i2', '2026-04-06', 'out', '-5', '0', { warehouseId: 'W2' })])).toBeNull();
  });

  it('reports quantities per warehouse at the end of a date', () => {
    const q = quantitiesAsOf(
      [mv('b1', '2026-04-01', 'in', '5', '1'), mv('t1', '2026-04-02', 'transfer_out', '-2'), mv('t2', '2026-04-03', 'transfer_in', '2', '0', { warehouseId: 'W2' })],
      '2026-04-02',
    );
    expect(q.get('W1')?.toString()).toBe('3');
    expect(q.get('W2')).toBeUndefined();
  });
});
