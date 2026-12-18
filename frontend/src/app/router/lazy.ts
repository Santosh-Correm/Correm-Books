import { createElement, type ComponentType } from 'react';
import { RequirePermission } from '@/app/route-guards/require-permission';
import type { Action, Resource } from '@/utils/permissions';

/** Route-level code splitting: the page's module is loaded only when the route is visited. */
export function page(load: () => Promise<{ default: ComponentType }>) {
  return { lazy: async () => ({ Component: (await load()).default }) };
}

/**
 * A lazy page behind a permission check. The backend enforces the same
 * permission on every endpoint; this only avoids showing a page that would fail.
 */
export function guarded(resource: Resource, action: Action, load: () => Promise<{ default: ComponentType }>) {
  return {
    lazy: async () => {
      const Page = (await load()).default;
      return { Component: () => createElement(RequirePermission, { resource, action, children: createElement(Page) }) };
    },
  };
}
