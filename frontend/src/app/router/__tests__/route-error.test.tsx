import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { beforeEach, describe, expect, it } from 'vitest';
import { AUTO_RELOAD_KEY, AUTO_RELOAD_WINDOW_MS, canAutoReload, claimAutoReload, isChunkLoadError, RouteErrorPage } from '../route-error';

const chunkError = () => new TypeError('Failed to fetch dynamically imported module: http://localhost:5180/src/modules/projects/pages/ProjectsPage.tsx?t=1');

function Boom(): never {
  throw new Error('render failed');
}

function renderAt(routes: RouteObject[], url = '/projects') {
  const router = createMemoryRouter([{ errorElement: <RouteErrorPage />, children: routes }], { initialEntries: [url] });
  return render(<RouterProvider router={router} />);
}

beforeEach(() => {
  window.sessionStorage.clear();
});

describe('isChunkLoadError', () => {
  it('recognises page-code load failures of every major browser and Vite', () => {
    expect(isChunkLoadError(chunkError())).toBe(true);
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module: http://x/a.js'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/a.css'))).toBe(true);
    expect(isChunkLoadError(Object.assign(new Error('Loading chunk 7 failed'), { name: 'ChunkLoadError' }))).toBe(true);
  });

  it('does not treat other failures as load failures', () => {
    expect(isChunkLoadError(new Error('render failed'))).toBe(false);
    expect(isChunkLoadError(new TypeError('Failed to fetch'))).toBe(false);
    expect(isChunkLoadError('Failed to fetch dynamically imported module')).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
  });
});

describe('automatic reload guard', () => {
  const href = 'http://localhost:5180/projects';

  it('allows one automatic reload per address within the window, then refuses so it never loops', () => {
    expect(canAutoReload(href, 1_000)).toBe(true);
    expect(claimAutoReload(href, 1_000)).toBe(true);
    expect(canAutoReload(href, 1_000 + AUTO_RELOAD_WINDOW_MS - 1)).toBe(false);
    expect(claimAutoReload(href, 1_000 + AUTO_RELOAD_WINDOW_MS - 1)).toBe(false);
    // Another address, or the same one after the window, may reload again.
    expect(canAutoReload('http://localhost:5180/budgets', 2_000)).toBe(true);
    expect(claimAutoReload(href, 1_000 + AUTO_RELOAD_WINDOW_MS)).toBe(true);
  });

  it('never reloads automatically when session storage is unavailable', () => {
    expect(canAutoReload(href, 1_000, null)).toBe(false);
    expect(claimAutoReload(href, 1_000, null)).toBe(false);
  });

  it('ignores an unreadable record instead of failing', () => {
    window.sessionStorage.setItem(AUTO_RELOAD_KEY, '{not json');
    expect(canAutoReload(href, 1_000)).toBe(true);
  });
});

describe('RouteErrorPage', () => {
  it('after an automatic reload already happened, explains the page could not be opened and offers Reload and the dashboard', async () => {
    claimAutoReload(window.location.href);
    renderAt([{ path: '/projects', lazy: () => Promise.reject(chunkError()) }]);
    expect(await screen.findByRole('heading', { name: 'This page could not be opened' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to dashboard' })).toHaveAttribute('href', '/dashboard');
    // No technical details (file paths, stack) reach the user.
    expect(screen.queryByText(/ProjectsPage\.tsx|dynamically imported/)).not.toBeInTheDocument();
  });

  it('shows a plain message for a page that throws while rendering', async () => {
    renderAt([{ path: '/projects', element: <Boom /> }]);
    expect(await screen.findByRole('heading', { name: 'Something went wrong on this page' })).toBeInTheDocument();
    expect(screen.queryByText('render failed')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument();
  });

  it('says "Page not found" for an address with no page', async () => {
    renderAt([{ path: '/projects', element: <p>Projects</p> }], '/nowhere');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
