import { useMatches } from 'react-router';
import { useSession } from '@/app/providers/session';
import { Badge } from '@/components/ui/badge';
import { Tooltip } from '@/components/ui/tooltip';
import { MenuIcon, SearchIcon } from '@/constants/icons';
import { ROLE_LABELS } from '@/utils/permissions';
import { Logo } from './logo';
import { NotificationsPanel } from './notifications-panel';

/** One colour per role (checklist 4.2): top administrator accent tint, then success, warning, neutral. */
const ROLE_TONE: Record<string, 'accent' | 'success' | 'warning' | 'neutral'> = { admin: 'accent', accountant: 'success', staff: 'warning', viewer: 'neutral' };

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
    // Checklist 4.2: 56px bar; left and right groups share the width equally so search stays centred.
    <header className="sticky top-0 z-(--z-header) flex h-(--header-height) items-center gap-3 border-b border-border bg-surface px-2 print-hidden sm:px-3">
      <div className="flex min-w-0 flex-1 basis-0 items-center gap-1.5">
        <Tooltip content={sidebarLabel} side="bottom">
          <button type="button" onClick={onToggleSidebar} aria-label={sidebarLabel} className="flex size-11 shrink-0 items-center justify-center rounded-md text-foreground-secondary transition-colors duration-150 hover:bg-surface-hover hover:text-foreground">
            <MenuIcon className="size-5" aria-hidden="true" />
          </button>
        </Tooltip>
        <Logo version={me.app.version} responsive />
        <span className="mx-1 hidden h-5 w-px shrink-0 bg-border md:block" aria-hidden="true" />
        {title && <span className="min-w-0 truncate text-sm font-medium text-foreground sm:text-base md:text-foreground-secondary">{title}</span>}
        <Badge tone={ROLE_TONE[me.role] ?? 'neutral'} className="ml-1 hidden shrink-0 sm:inline-flex">{ROLE_LABELS[me.role] ?? me.role}</Badge>
      </div>

      <div className="hidden w-full max-w-md justify-center md:flex lg:max-w-xl">
        <button
          type="button"
          onClick={onOpenSearch}
          className="relative flex h-10 w-full items-center rounded-full border border-input bg-background pr-20 pl-10 text-base text-muted-foreground transition-colors duration-150 hover:border-border-strong"
          aria-keyshortcuts="Control+K Meta+K"
        >
          <SearchIcon className="absolute left-3.5 size-4" aria-hidden="true" />
          <span className="flex-1 text-left">Search</span>
          <span className="absolute right-3 flex gap-1" aria-hidden="true">
            <kbd className="rounded-[4px] border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] leading-none text-muted-foreground">Ctrl</kbd>
            <kbd className="rounded-[4px] border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] leading-none text-muted-foreground">K</kbd>
          </span>
        </button>
      </div>

      <div className="flex flex-1 basis-0 items-center justify-end gap-1">
        <button type="button" onClick={onOpenSearch} aria-label="Search" className="flex size-11 items-center justify-center rounded-md text-foreground-secondary transition-colors duration-150 hover:bg-surface-hover hover:text-foreground md:hidden">
          <SearchIcon className="size-5" aria-hidden="true" />
        </button>
        <NotificationsPanel />
      </div>
    </header>
  );
}
