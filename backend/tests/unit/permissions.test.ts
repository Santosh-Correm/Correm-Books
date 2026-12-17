import { describe, expect, it } from 'vitest';
import { RESOURCES, can, mapSuiteRole, permissionsOf } from '../../src/platform/permissions/permissions.js';

describe('role mapping', () => {
  it.each([
    ['admin', 'admin'],
    ['Owner', 'admin'],
    ['accountant', 'accountant'],
    ['member', 'staff'],
    ['viewer', 'viewer'],
    ['something-new', 'viewer'],
    ['', 'viewer'],
  ])('suite role %s -> %s', (suite, app) => {
    expect(mapSuiteRole(suite)).toBe(app);
  });
});

describe('permission matrix', () => {
  it('gives admin every action on every resource', () => {
    for (const r of RESOURCES) expect(can('admin', r, 'delete')).toBe(true);
  });

  it('lets an accountant post accounting entries but not change settings', () => {
    expect(can('accountant', 'accounting', 'create')).toBe(true);
    expect(can('accountant', 'settings', 'edit')).toBe(false);
    expect(can('accountant', 'audit', 'view')).toBe(true);
  });

  it('keeps staff away from the ledger, deletes and the audit log', () => {
    expect(can('staff', 'sales', 'create')).toBe(true);
    expect(can('staff', 'sales', 'delete')).toBe(false);
    expect(can('staff', 'accounting', 'view')).toBe(false);
    expect(can('staff', 'audit', 'view')).toBe(false);
  });

  it('makes viewer read-only', () => {
    for (const r of RESOURCES) {
      for (const a of ['create', 'edit', 'delete', 'approve'] as const) expect(can('viewer', r, a)).toBe(false);
    }
    expect(can('viewer', 'reports', 'view')).toBe(true);
  });

  it('exposes a complete permission list per role', () => {
    const p = permissionsOf('staff');
    expect(Object.keys(p).sort()).toEqual([...RESOURCES].sort());
    expect(p.audit).toEqual([]);
  });
});
