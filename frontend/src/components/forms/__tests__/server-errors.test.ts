import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/errors';
import { applyServerErrors } from '../server-errors';

describe('applyServerErrors', () => {
  it('puts backend field issues on the matching form fields', () => {
    const err = new ApiError(400, 'VALIDATION_FAILED', 'Invalid', [
      { path: 'body.placeOfSupply', message: 'Unknown state' },
      { path: 'body.addresses.0.line1', message: 'Required' },
      { path: 'query.page', message: 'Ignored' },
      { message: 'No path' },
    ]);
    const setError = vi.fn();
    const n = applyServerErrors(err, setError, { placeOfSupply: 'state' });
    expect(n).toBe(2);
    expect(setError).toHaveBeenCalledWith('state', { type: 'server', message: 'Unknown state' });
    expect(setError).toHaveBeenCalledWith('addresses.0.line1', { type: 'server', message: 'Required' });
  });

  it('attaches nothing for errors without field details', () => {
    const setError = vi.fn();
    expect(applyServerErrors(new Error('network down'), setError)).toBe(0);
    expect(setError).not.toHaveBeenCalled();
  });
});
