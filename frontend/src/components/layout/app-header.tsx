import { useMatches } from 'react-router';
import { useSession } from '@/app/providers/session';
import { Tooltip } from '@/components/ui/tooltip';
import { MenuIcon, SearchIcon } from '@/constants/icons';
import { ROLE_LABELS } from '@/utils/permissions';
import { Logo } from './logo';
import { NotificationsPanel } from './notifications-panel';

export interface RouteHandle {
  title?: string;
}

/** The current page's title from the route definitions (shown next to the logo, as in HRMS). */
export function useRouteTitle(): string | undefined {
  const matches = useMatches();
  for (let i = matches.length - 1; i >= 0; i--) {
    const h = matches[i]?.handle as RouteHandle | undefined;
    if (h?.title) return h.title;
  }
  return undefined;
}

export function AppHeader({ onToggleSidebar, sidebarLabel, onOpenSearch }: { onToggleSidebar: () => void; sidebarLabel: string; onOpenSearch: () => void }) {
  const { me } = useSession();
  const title = useRouteTitle();

  return (
    <header className="sticky top-0 z-(--z-header) flex h-(--header-height) items-center gap-3 border-b border-border bg-surface px-3 print-hidden sm:px-4">
      <Tooltip content={sidebarLabel} side="bottom">
        <button type="button" onClick={onToggleSidebar} aria-label={sidebarLabel} className="flex size-10 items-center justify-center rounded-md text-foreground-secondary hover:bg-surface-hover">
          <MenuIcon className="size-5" aria-hidden="true" />
        </button>
      </Tooltip>
      <Logo version={me.app.version} />
      {title && (
        <div className="hidden items-center gap-3 md:flex">
          <span className="h-7 w-px bg-border" aria-hidden="true" />
          <span className="text-lg font-medium text-foreground">{title}</span>
          <span className="rounded-full border border-border bg-surface-hover px-2.5 py-0.5 text-[13px] font-medium text-foreground-secondary">{ROLE_LABELS[me.role] ?? me.role}</span>
        </div>
      )}

      <div className="flex flex-1 justify-center px-2">
        <button
          type="button"
          onClick={onOpenSearch}
          className="hidden h-10 w-full max-w-xl items-center gap-3 rounded-full border border-input bg-surface-muted px-4 text-sm text-muted-foreground hover:border-foreground-secondary sm:flex"
          aria-keyshortcuts="Control+K Meta+K"
        >
          <SearchIcon className="size-4" aria-hidden="true" />
          <span className="flex-1 text-left">Search</span>
          <kbd className="rounded border border-border bg-surface px-1.5 font-mono text-xs">Ctrl</kbd>
          <kbd className="rounded border border-border bg-surface px-1.5 font-mono text-xs">K</kbd>
        </button>
      </div>

      <div className="flex items-center gap-1">
        <button type="button" onClick={onOpenSearch} aria-label="Search" className="flex size-9 items-center justify-center rounded-md text-foreground-secondary hover:bg-surface-hover sm:hidden">
          <SearchIcon className="size-5" aria-hidden="true" />
        </button>
        <NotificationsPanel />
      </div>
    </header>
  );
}
