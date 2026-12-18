import { describe, expect, it } from 'vitest';
import { listErrorMessage } from '../list-error';

describe('listErrorMessage', () => {
  it('reads a list-level issue filed under root by the zod resolver', () => {
    expect(listErrorMessage({ root: { message: 'Only one contact person can be primary' } })).toBe('Only one contact person can be primary');
  });

  it('reads a message set on the list itself', () => {
    expect(listErrorMessage({ message: 'Add at least one line' })).toBe('Add at least one line');
  });

  it('prefers root and ignores empty or missing messages', () => {
    expect(listErrorMessage({ message: 'list', root: { message: 'root' } })).toBe('root');
    expect(listErrorMessage({ message: '' })).toBeUndefined();
    expect(listErrorMessage({})).toBeUndefined();
    expect(listErrorMessage(undefined)).toBeUndefined();
  });
});
