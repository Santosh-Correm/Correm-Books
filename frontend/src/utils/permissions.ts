/** Mirrors the backend's resources and actions (backend/src/platform/permissions/permissions.ts). */
export const RESOURCES = [
  'customers', 'vendors', 'items', 'sales', 'purchases', 'expenses', 'banking', 'accounting', 'gst', 'reports',
  'projects', 'employees', 'payroll', 'approvals', 'documents', 'settings', 'integrations', 'audit', 'users',
] as const;
export type Resource = (typeof RESOURCES)[number];
export type Action = 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'export';
export type PermissionMap = Partial<Record<string, readonly string[]>>;
export type Permission = readonly [Resource, Action];

/** True when the map grants `action` on `resource`. The backend checks again on every call. */
export function hasPermission(map: PermissionMap | undefined, resource: Resource, action: Action): boolean {
  return map?.[resource]?.includes(action) ?? false;
}

export const ROLE_LABELS: Record<string, string> = { admin: 'Admin', accountant: 'Accountant', staff: 'Staff', viewer: 'Viewer' };
