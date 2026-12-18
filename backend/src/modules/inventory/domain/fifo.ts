import { Decimal, ZERO, allocate, roundTo } from '../../../common/money/money.js';

/**
 * Module 7 — FIFO stock valuation (pure: no database, no I/O).
 *
 * An item's stock movements are replayed in a fixed order and the cost of the
 * stock on hand is kept as FIFO layers (quantity + value). The replay returns
 * the value of every movement; the service stores those values and posts the
 * Inventory Asset journals from them, so the ledger always equals the replay.
 *
 * Order of the replay (the same order is used for the never-negative check):
 *   1. movement date;
 *   2. phase on that date: stock received at a known cost (bills, opening
 *      stock, quantity increases) and transfers in, then value adjustments,
 *      then stock going out (sales, vendor credits, decreases, transfers out),
 *      then customer returns — so a purchase can be sold the same day, and a
 *      return dated the same day as its sale comes back at that sale's cost;
 *   3. creation order (`seq`).
 *
 * Valuation is per item across all warehouses: transfers only move quantity
 * between warehouses and are ignored here. Values are rounded to paise at
 * every step and taken from the layers exactly, so the value on hand is
 * always the sum of the movement values.
 */

export type MovementKind = 'in' | 'value' | 'out' | 'return' | 'transfer_in' | 'transfer_out';

export interface ReplayMovement {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  kind: MovementKind;
  /** Signed quantity: positive in, negative out, zero for a value adjustment. */
  quantity: Decimal;
  /** `in`: value of the stock received (≥ 0). `value`: signed change of value. Ignored otherwise. */
  value: Decimal;
  /** Tie-breaker inside one date and phase: creation order (e.g. created-at timestamp, then id). */
  seq: string;
  warehouseId: string;
  /** `return`: the outbound movements (the linked invoice's, same item) whose cost the goods come back at. */
  costFrom?: readonly string[] | undefined;
}

export interface Layer {
  /** The movement that created the layer. */
  movementId: string;
  date: string;
  quantity: Decimal;
  value: Decimal;
}

export interface ReplayResult {
  /** Signed value of every movement that is not a transfer. */
  values: Map<string, Decimal>;
  /** Cost layers left on hand, oldest first. */
  layers: Layer[];
  quantity: Decimal;
  value: Decimal;
}

export type StockReplayProblem = 'insufficient' | 'no_stock_for_value' | 'value_below_zero';

export class StockReplayError extends Error {
  constructor(
    readonly problem: StockReplayProblem,
    readonly movementId: string,
    readonly date: string,
    /** insufficient: missing quantity; value_below_zero: missing value. */
    readonly shortBy: Decimal,
  ) {
    super(`stock replay: ${problem} at movement ${movementId} on ${date}`);
    this.name = 'StockReplayError';
  }
}

const PHASE: Record<MovementKind, number> = { in: 0, transfer_in: 0, value: 1, out: 2, transfer_out: 2, return: 3 };

/** Replay order (see the module comment). */
export function compareMovements(a: ReplayMovement, b: ReplayMovement): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const p = PHASE[a.kind] - PHASE[b.kind];
  if (p !== 0) return p;
  if (a.seq !== b.seq) return a.seq < b.seq ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function sortMovements<T extends ReplayMovement>(movements: readonly T[]): T[] {
  return [...movements].sort(compareMovements);
}

const round2 = (d: Decimal) => roundTo(d, 2);

/** value × part / whole, in paise (whole > 0). */
function share(value: Decimal, part: Decimal, whole: Decimal): Decimal {
  return part.eq(whole) ? value : round2(value.times(part).dividedBy(whole));
}

/**
 * Replays one item's movements and values them FIFO. Throws StockReplayError
 * when stock would go out that is not on hand, a value adjustment finds no
 * stock, or a value adjustment would take the value below zero.
 */
export function replayFifo(movements: readonly ReplayMovement[]): ReplayResult {
  const layers: Layer[] = [];
  const values = new Map<string, Decimal>();
  let lastIn: { quantity: Decimal; value: Decimal } | null = null;
  let lastOut: { quantity: Decimal; value: Decimal } | null = null;
  const outs = new Map<string, { quantity: Decimal; value: Decimal }>();
  const onHand = () => layers.reduce<Decimal>((s, l) => s.plus(l.quantity), ZERO);
  const valueOnHand = () => layers.reduce<Decimal>((s, l) => s.plus(l.value), ZERO);

  for (const m of sortMovements(movements)) {
    switch (m.kind) {
      case 'transfer_in':
      case 'transfer_out':
        break;
      case 'in': {
        if (m.quantity.lte(0)) throw new Error(`stock replay: inbound movement ${m.id} needs a positive quantity`);
        const value = round2(m.value);
        if (value.isNegative()) throw new Error(`stock replay: inbound movement ${m.id} has a negative value`);
        layers.push({ movementId: m.id, date: m.date, quantity: m.quantity, value });
        values.set(m.id, value);
        lastIn = { quantity: m.quantity, value };
        break;
      }
      case 'return': {
        if (m.quantity.lte(0)) throw new Error(`stock replay: return ${m.id} needs a positive quantity`);
        const linked = (m.costFrom ?? []).map((id) => outs.get(id)).filter((x): x is { quantity: Decimal; value: Decimal } => x !== undefined);
        const basis =
          linked.length > 0 && linked.length === (m.costFrom ?? []).length
            ? linked.reduce((s, o) => ({ quantity: s.quantity.plus(o.quantity), value: s.value.plus(o.value) }), { quantity: ZERO, value: ZERO })
            : (lastOut ?? lastIn);
        const value = basis && basis.quantity.gt(0) ? round2(basis.value.times(m.quantity).dividedBy(basis.quantity)) : ZERO;
        layers.push({ movementId: m.id, date: m.date, quantity: m.quantity, value });
        values.set(m.id, value);
        break;
      }
      case 'value': {
        const delta = round2(m.value);
        const quantity = onHand();
        if (quantity.lte(0)) throw new StockReplayError('no_stock_for_value', m.id, m.date, ZERO);
        const total = valueOnHand();
        if (total.plus(delta).isNegative()) throw new StockReplayError('value_below_zero', m.id, m.date, total.plus(delta).negated());
        spreadValue(layers, delta, total);
        values.set(m.id, delta);
        break;
      }
      case 'out': {
        let need = m.quantity.negated();
        if (need.lte(0)) throw new Error(`stock replay: outbound movement ${m.id} needs a negative quantity`);
        const available = onHand();
        if (available.lt(need)) throw new StockReplayError('insufficient', m.id, m.date, need.minus(available));
        let taken = ZERO;
        while (need.gt(0)) {
          const layer = layers[0];
          if (!layer) throw new Error('stock replay: layers exhausted');
          if (layer.quantity.lte(need)) {
            taken = taken.plus(layer.value);
            need = need.minus(layer.quantity);
            layers.shift();
          } else {
            const v = share(layer.value, need, layer.quantity);
            taken = taken.plus(v);
            layer.quantity = layer.quantity.minus(need);
            layer.value = layer.value.minus(v);
            need = ZERO;
          }
        }
        values.set(m.id, taken.negated());
        const out = { quantity: m.quantity.negated(), value: taken };
        outs.set(m.id, out);
        lastOut = out;
        break;
      }
    }
  }
  return { values, layers, quantity: onHand(), value: valueOnHand() };
}

/**
 * Spreads a change of value over the layers on hand in proportion to their
 * quantity. If that would take a layer below zero (a layer worth little for
 * its quantity), the change is spread in proportion to value instead, which
 * never does while the total stays at or above zero.
 */
function spreadValue(layers: Layer[], delta: Decimal, total: Decimal): void {
  if (delta.isZero()) return;
  const byQuantity = allocate(delta, layers.map((l) => l.quantity));
  let parts = byQuantity;
  if (layers.some((l, i) => l.value.plus(byQuantity[i] ?? ZERO).isNegative())) {
    parts = total.isZero() ? byQuantity : allocate(delta, layers.map((l) => l.value));
  }
  const next = layers.map((l, i) => l.value.plus(parts[i] ?? ZERO));
  // Paise rounding can leave a layer a paisa below zero when the total reaches exactly zero: move it to the largest layer.
  let deficit = ZERO;
  next.forEach((v, i) => {
    if (v.isNegative()) {
      deficit = deficit.plus(v.negated());
      next[i] = ZERO;
    }
  });
  if (deficit.gt(0)) {
    const largest = next.reduce((best, v, i) => (v.gt(next[best] ?? ZERO) ? i : best), 0);
    next[largest] = (next[largest] ?? ZERO).minus(deficit);
  }
  layers.forEach((l, i) => {
    l.value = next[i] ?? ZERO;
  });
}

export interface WarehouseShortfall {
  movementId: string;
  warehouseId: string;
  date: string;
  shortBy: Decimal;
}

/**
 * The first point at which a warehouse would hold less than nothing of the
 * item (transfers included: out of the source on the transfer date, into the
 * destination when received). Null when every warehouse stays at or above zero.
 */
export function firstShortfall(movements: readonly ReplayMovement[]): WarehouseShortfall | null {
  const running = new Map<string, Decimal>();
  for (const m of sortMovements(movements)) {
    if (m.quantity.isZero()) continue;
    const q = (running.get(m.warehouseId) ?? ZERO).plus(m.quantity);
    running.set(m.warehouseId, q);
    if (q.isNegative()) return { movementId: m.id, warehouseId: m.warehouseId, date: m.date, shortBy: q.negated() };
  }
  return null;
}

/** Quantity of each warehouse at the end of a date (all movements dated on or before it). */
export function quantitiesAsOf(movements: readonly Pick<ReplayMovement, 'date' | 'quantity' | 'warehouseId'>[], asOf: string): Map<string, Decimal> {
  const out = new Map<string, Decimal>();
  for (const m of movements) {
    if (m.date > asOf) continue;
    out.set(m.warehouseId, (out.get(m.warehouseId) ?? ZERO).plus(m.quantity));
  }
  return out;
}

export { Decimal };
