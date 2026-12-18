import { useEffect, type ReactNode } from 'react';
import { isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { DashboardIcon, RefreshIcon, WarningIcon } from '@/constants/icons';
import { cn } from '@/utils/cn';

/** Session storage key for the last automatic reload (address and time). A UI flag only, never a secret. */
export const AUTO_RELOAD_KEY = 'cb-auto-reload';
/** A second failure of the same address within this window shows the message instead of reloading again. */
export const AUTO_RELOAD_WINDOW_MS = 30_000;

/**
 * True when a page's code could not be fetched: a new version was deployed
 * (old file names are gone), the dev server renamed a file, or the connection
 * dropped while the page was opening. Reloading fetches the current version.
 */
export function isChunkLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'ChunkLoadError') return true;
  return /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|unable to preload css/i.test(error.message);
}

function sessionStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Whether this address may reload itself now: not if it already did so within
 * the window (that would loop), and not when session storage is unavailable
 * (the loop could not be prevented). Reads only; `claimAutoReload` records it.
 */
export function canAutoReload(href: string, now = Date.now(), storage: Storage | null = sessionStore()): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(AUTO_RELOAD_KEY);
    if (!raw) return true;
    const last = JSON.parse(raw) as { href?: unknown; at?: unknown };
    return !(last.href === href && typeof last.at === 'number' && now - last.at >= 0 && now - last.at < AUTO_RELOAD_WINDOW_MS);
  } catch {
    return true;
  }
}

/** Records an automatic reload of `href`; false if it may not reload (see canAutoReload). */
export function claimAutoReload(href: string, now = Date.now(), storage: Storage | null = sessionStore()): boolean {
  if (!storage || !canAutoReload(href, now, storage)) return false;
  try {
    storage.setItem(AUTO_RELOAD_KEY, JSON.stringify({ href, at: now }));
    return true;
  } catch {
    return false;
  }
}

const reload = () => { window.location.reload(); };

function Message({ title, children, actions, fullPage }: { title: string; children: ReactNode; actions: ReactNode; fullPage: boolean }) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-16 text-center', fullPage && 'min-h-screen bg-background')} role="alert">
      <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-danger-soft text-danger [&_svg]:size-6" aria-hidden="true">
        <WarningIcon />
      </div>
      <h1 className="text-lg font-semibold text-foreground" tabIndex={-1}>{title}</h1>
      <div className="mt-1 max-w-md text-sm text-muted-foreground">{children}</div>
      <div className="mt-5 flex flex-wrap justify-center gap-2">{actions}</div>
    </div>
  );
}

/**
 * Shown by the router when opening a page fails (its code could not be
 * loaded, or it threw while starting). Inside the app it replaces only the
 * page, so the header and sidebar keep working. A page whose code is out of
 * date reloads itself once to fetch the current version; if that does not
 * help, the user gets a clear message and a Reload button, never a loop.
 */
export function RouteErrorPage({ fullPage = false }: { fullPage?: boolean }) {
  const error = useRouteError();
  const chunk = isChunkLoadError(error);
  const autoReload = chunk && canAutoReload(window.location.href);

  useEffect(() => {
    if (autoReload && claimAutoReload(window.location.href)) reload();
  }, [autoReload]);

  if (autoReload) return <PageLoader />;

  const home = (
    <Button variant="secondary" icon={<DashboardIcon />} asChild>
      <Link to="/dashboard">Go to dashboard</Link>
    </Button>
  );
  const reloadButton = (
    <Button icon={<RefreshIcon />} onClick={reload}>
      Reload page
    </Button>
  );

  if (chunk) {
    return (
      <Message title="This page could not be opened" fullPage={fullPage} actions={<>{reloadButton}{home}</>}>
        CORREM BOOKS may have been updated, or the connection dropped while the page was loading. Reload to continue; nothing you saved is affected.
      </Message>
    );
  }
  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <Message title="Page not found" fullPage={fullPage} actions={home}>
        This address does not match any page in CORREM BOOKS.
      </Message>
    );
  }
  return (
    <Message title="Something went wrong on this page" fullPage={fullPage} actions={<>{reloadButton}{home}</>}>
      The page stopped unexpectedly. Reload to try again; nothing you saved is affected. If it keeps happening, tell your administrator which page you opened.
    </Message>
  );
}
