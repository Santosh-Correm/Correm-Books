/**
 * App roles and permissions (Module 14).
 *
 * The suite sends each member's role (admin, member, …). CORREM BOOKS maps it
 * to an app role and checks permissions per resource and action in the backend.
 * Unknown suite roles get the least privilege (viewer). Organisation-specific
 * custom roles are a later Module 14 feature and will extend — not replace — this
 * matrix. The mapping is a product design decision awaiting owner confirmation
 * (docs/decisions/DECISION_LOG.md, ADR-009).
 */

export const RESOURCES = [
  'customers',
  'vendors',
  'items',
  'sales',
  'purchases',
  'expenses',
  'banking',
  'accounting',
  'gst',
  'reports',
  'projects',
  'employees',
  'payroll',
  'approvals',
  'documents',
  'settings',
  'integrations',
  'audit',
  'users',
] as const;
export type Resource = (typeof RESOURCES)[number];

export const ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'export'] as const;
export type Action = (typeof ACTIONS)[number];

export const APP_ROLES = ['admin', 'accountant', 'staff', 'viewer'] as const;
export type AppRole = (typeof APP_ROLES)[number];

type Grants = Partial<Record<Resource, readonly Action[]>>;

const ALL = ACTIONS;
const VIEW = ['view'] as const;
const WORK = ['view', 'create', 'edit'] as const;

const TRANSACTIONAL: Resource[] = ['customers', 'vendors', 'items', 'sales', 'purchases', 'expenses', 'projects', 'documents'];

const MATRIX: Record<AppRole, Grants> = {
  admin: Object.fromEntries(RESOURCES.map((r) => [r, ALL])),
  accountant: {
    ...Object.fromEntries(TRANSACTIONAL.map((r) => [r, ALL])),
    banking: ALL,
    accounting: ALL,
    gst: ALL,
    // Employee records and pay are confidential: accountants and admins only (ADR-009 pending).
    employees: ALL,
    payroll: ALL,
    reports: ['view', 'export'],
    approvals: ['view', 'approve'],
    settings: VIEW,
    integrations: VIEW,
    audit: ['view', 'export'],
    users: VIEW,
  },
  staff: {
    ...Object.fromEntries(TRANSACTIONAL.map((r) => [r, WORK])),
    approvals: VIEW,
    settings: VIEW,
  },
  viewer: {
    ...Object.fromEntries(TRANSACTIONAL.map((r) => [r, VIEW])),
    banking: VIEW,
    accounting: VIEW,
    gst: VIEW,
    reports: VIEW,
    approvals: VIEW,
  },
};

const SUITE_ROLE_MAP: Record<string, AppRole> = {
  owner: 'admin',
  admin: 'admin',
  administrator: 'admin',
  superadmin: 'admin',
  accountant: 'accountant',
  finance: 'accountant',
  member: 'staff',
  user: 'staff',
  staff: 'staff',
  employee: 'staff',
  viewer: 'viewer',
  readonly: 'viewer',
  guest: 'viewer',
};

export function mapSuiteRole(suiteRole: string): AppRole {
  return SUITE_ROLE_MAP[suiteRole.trim().toLowerCase()] ?? 'viewer';
}

export function can(role: AppRole, resource: Resource, action: Action): boolean {
  return MATRIX[role][resource]?.includes(action) ?? false;
}

/** Full permission list for a role, e.g. for the frontend to shape navigation (never for enforcement). */
export function permissionsOf(role: AppRole): Record<Resource, Action[]> {
  return Object.fromEntries(RESOURCES.map((r) => [r, [...(MATRIX[role][r] ?? [])]])) as Record<Resource, Action[]>;
}
