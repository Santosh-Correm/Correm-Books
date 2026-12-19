import { Link } from 'react-router';
import { ApiError, asApiError } from '@/api/errors';
import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/utils/dates';
import { formatQuantity } from '@/utils/money';

const STOCK_RULES = new Set(['insufficient_stock', 'stock_revaluation_locked', 'stock_not_on_hand', 'stock_value_below_zero']);

/** A refusal of the stock ledger (not enough stock, a locked period would be revalued …). */
export function isStockProblem(err: unknown): boolean {
  const rule = asApiError(err).rule;
  return rule !== undefined && STOCK_RULES.has(rule);
}

/** Router state carrying a stock refusal to the next page (history state must be plain data). */
export function stockProblemState(err: unknown): { stockProblem: { status: number; code: string; message: string; details: unknown } } {
  const e = asApiError(err);
  return { stockProblem: { status: e.status, code: e.code, message: e.message, details: e.details } };
}

/** The stock refusal carried in router state by `stockProblemState`, if any. */
export function stockProblemFromState(state: unknown): ApiError | null {
  if (!state || typeof state !== 'object' || !('stockProblem' in state)) return null;
  const p = (state as { stockProblem?: { status?: unknown; code?: unknown; message?: unknown; details?: unknown } }).stockProblem;
  if (!p || typeof p.message !== 'string') return null;
  return new ApiError(typeof p.status === 'number' ? p.status : 422, typeof p.code === 'string' ? p.code : 'BUSINESS_RULE_VIOLATION', p.message, p.details);
}

const text = (d: Record<string, unknown>, k: string): string | null => (typeof d[k] === 'string' && d[k] ? d[k] : null);

/**
 * Explains a stock refusal in place (toasts disappear): which item, where, on
 * which date and by how much; or which document in the locked period would be
 * revalued. Stock never goes below zero in any warehouse on any date.
 */
export function StockProblemAlert({ error, onDismiss, className }: { error: unknown; onDismiss?: () => void; className?: string }) {
  const e: ApiError = asApiError(error);
  const d = (e.details && typeof e.details === 'object' ? e.details : {}) as Record<string, unknown>;
  const itemId = text(d, 'itemId');
  const dismiss = onDismiss && <Button variant="ghost" size="sm" onClick={onDismiss}>Dismiss</Button>;
  if (e.rule === 'insufficient_stock') {
    const where = text(d, 'warehouseName');
    const date = text(d, 'date');
    const short = text(d, 'shortBy');
    return (
      <InlineAlert tone="danger" title="Not enough stock" className={className}>
        <p>
          {text(d, 'itemName') ?? 'An item'}
          {where ? ` in ${where}` : ''} would be {short ? formatQuantity(short) : 'some units'} short{date ? ` on ${formatDate(date)}` : ''}
          {text(d, 'sourceNumber') ? ` (at ${text(d, 'sourceNumber') ?? ''})` : ''}. Stock can never go below zero in a warehouse, on any date.
        </p>
        <p className="mt-1">Record the purchase, opening stock or transfer that brings the goods in first, date this document later, or choose another warehouse.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {itemId && <Button variant="secondary" size="sm" asChild><Link to={`/inventory/items/${itemId}?tab=stock`}>See stock of this item</Link></Button>}
          {dismiss}
        </div>
      </InlineAlert>
    );
  }
  if (e.rule === 'stock_revaluation_locked') {
    const lockDate = text(d, 'lockDate');
    return (
      <InlineAlert tone="danger" title="This would change costs in a locked period" className={className}>
        <p>{e.message}</p>
        {lockDate && <p className="mt-1">Books are locked up to {formatDate(lockDate)}. Stock is valued first-in first-out, so a change dated earlier re-costs later sales.</p>}
        {dismiss && <div className="mt-2">{dismiss}</div>}
      </InlineAlert>
    );
  }
  return (
    <InlineAlert tone="danger" title="Stock could not be updated" className={className}>
      <p>{e.message}</p>
      {(itemId || dismiss) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {itemId && <Button variant="secondary" size="sm" asChild><Link to={`/inventory/items/${itemId}?tab=stock`}>See stock of this item</Link></Button>}
          {dismiss}
        </div>
      )}
    </InlineAlert>
  );
}
