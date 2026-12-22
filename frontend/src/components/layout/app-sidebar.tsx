import { useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { useSession } from '@/app/providers/session';
import { NAVIGATION, type NavGroup, type NavItem } from '@/app/navigation';
import { Tooltip } from '@/components/ui/tooltip';
import { ChevronDown } from '@/constants/icons';
import { cn } from '@/utils/cn';
import { hasPermission } from '@/utils/permissions';
import { ProfileMenu } from './profile-menu';

/** Navigation the user may see: items without view permission are hidden (the backend refuses them anyway). */
export function useVisibleNavigation(): NavGroup[] {
  const { me } = useSession();
  return NAVIGATION.map((g) => ({
    ...g,
    items: g.items
      .filter((i) => !i.permission || hasPermission(me.permissions, i.permission[0], i.permission[1]))
      .map((i) => ({ ...i, children: i.children?.filter((c) => !c.permission || hasPermission(me.permissions, c.permission[0], c.permission[1])) })),
  })).filter((g) => g.items.length > 0);
}

const itemBase =
  'group relative flex min-h-11 items-center gap-3 rounded-md px-3 text-[15px] leading-[1.5] font-medium text-foreground-secondary transition-colors duration-150 hover:bg-surface-hover/70 hover:text-foreground lg:min-h-10';
const activeItem =
  'bg-surface-hover font-semibold text-accent hover:bg-surface-hover hover:text-accent before:absolute before:top-0 before:-left-3 before:h-full before:w-[3px] before:rounded-r-sm before:bg-brand-amber';

function isWithin(pathname: string, to: string): boolean {
  return pathname === to || pathname.startsWith(`${to}/`);
}

function UnavailableMark() {
  return (
    <span className="ml-auto shrink-0 rounded-full bg-neutral-soft px-1.5 py-px text-[10px] font-medium text-muted-foreground">
      soon<span className="sr-only"> (not available yet)</span>
    </span>
  );
}

function ExpandedItem({ item, onNavigate }: { item: NavItem; onNavigate: (() => void) | undefined }) {
  const { pathname } = useLocation();
  const within = isWithin(pathname, item.to);
  const [open, setOpen] = useState(within);
  const Icon = item.icon;
  const hasChildren = !!item.children?.length;
  const listId = `nav-${item.to.replace(/\W/g, '-')}`;

  return (
    <li>
      <div className="relative flex items-center">
        <NavLink
          to={item.to}
          end={!hasChildren}
          onClick={onNavigate}
          className={({ isActive }) => cn(itemBase, 'min-w-0 flex-1', (isActive || (hasChildren && within)) && activeItem, hasChildren && 'pr-10')}
        >
          <Icon className="size-5 shrink-0" aria-hidden="true" />
          <span className="truncate">{item.label}</span>
          {item.unavailable && <UnavailableMark />}
        </NavLink>
        {hasChildren && (
          <button
            type="button"
            className="absolute right-1 flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            aria-expanded={open || within}
            aria-controls={listId}
            aria-label={`${open || within ? 'Hide' : 'Show'} ${item.label} pages`}
            onClick={() => { setOpen(!(open || within)); }}
          >
            <ChevronDown className={cn('size-4 transition-transform', (open || within) && 'rotate-180')} aria-hidden="true" />
          </button>
        )}
      </div>
      {hasChildren && (open || within) && (
        <ul id={listId} className="mt-0.5 mb-1 ml-[22px] space-y-0.5 border-l border-border pl-3">
          {item.children?.map((c) => (
            <li key={c.to}>
              <NavLink
                to={c.to}
                end
                onClick={onNavigate}
                className={({ isActive }) =>
                  cn(
                    'flex min-h-9 min-w-0 items-center gap-2 rounded-md px-2.5 text-sm text-foreground-secondary transition-colors duration-150 hover:bg-surface-hover/70 hover:text-foreground',
                    (isActive || (c.to !== item.to && isWithin(pathname, c.to))) && 'bg-surface-hover font-semibold text-accent hover:text-accent',
                  )
                }
              >
                <span className="truncate">{c.label}</span>
                {c.unavailable && <UnavailableMark />}
              </NavLink>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

const railItem =
  'relative mx-auto flex size-11 items-center justify-center rounded-lg text-foreground-secondary transition-colors duration-(--duration-fast) hover:bg-surface-hover hover:text-foreground';
// The amber bar sits on the rail's left edge: (72 px rail − 1 px border − 44 px item) / 2 = 13.5 px.
const railActive = 'bg-surface-hover text-accent hover:text-accent before:absolute before:top-2 before:bottom-2 before:-left-[13.5px] before:w-[3px] before:rounded-r-sm before:bg-brand-amber';

function CollapsedItem({ item }: { item: NavItem }) {
  const { pathname } = useLocation();
  const Icon = item.icon;
  return (
    <li>
      <Tooltip content={item.unavailable ? `${item.label} (not available yet)` : item.label} side="right">
        {/* A plain class string: the tooltip trigger (Radix Slot) cannot merge NavLink's function form. */}
        <NavLink
          to={item.to}
          aria-label={item.unavailable ? `${item.label} (not available yet)` : item.label}
          className={cn(railItem, isWithin(pathname, item.to) && railActive, item.unavailable && !isWithin(pathname, item.to) && 'text-muted-foreground')}
        >
          <Icon className="size-5" aria-hidden="true" />
        </NavLink>
      </Tooltip>
    </li>
  );
}

/**
 * HRMS-style sidebar: grouped links with small headings, amber bar on the active
 * item; collapsed it becomes an icon rail with separators and tooltips.
 */
export function SidebarNav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const groups = useVisibleNavigation();
  return (
    <nav aria-label="Main" className={cn('min-h-0 flex-1 overflow-x-hidden overflow-y-auto scrollbar-thin', collapsed ? 'px-0 py-5' : 'px-3 py-4')}>
      {groups.map((g, gi) => (
        <div key={g.label} className={cn(gi > 0 && 'mt-4')}>
          {collapsed && gi > 0 && <div className="mx-auto mb-4 h-px w-8 bg-border" aria-hidden="true" />}
          {collapsed ? (
            <h2 className="sr-only">{g.label}</h2>
          ) : (
            <h2 className="mb-1 px-3 text-xs font-medium text-muted-foreground">{g.label}</h2>
          )}
          <ul className={collapsed ? 'space-y-1.5' : 'space-y-0.5'}>
            {g.items.map((item) => (collapsed ? <CollapsedItem key={item.to} item={item} /> : <ExpandedItem key={item.to} item={item} onNavigate={onNavigate} />))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function AppSidebar({ collapsed }: { collapsed: boolean }) {
  return (
    <aside
      className={cn(
        'sticky top-(--header-height) hidden h-[calc(100vh-var(--header-height))] shrink-0 flex-col border-r border-border bg-sidebar transition-[width] duration-(--duration-base) print-hidden lg:flex',
        collapsed ? 'w-(--sidebar-width-collapsed)' : 'w-(--sidebar-width)',
      )}
      aria-label="Sidebar"
    >
      <SidebarNav collapsed={collapsed} />
      <div className={cn('border-t border-border', collapsed ? 'flex justify-center py-2' : 'p-2')}>
        <ProfileMenu variant={collapsed ? 'rail' : 'footer'} />
      </div>
    </aside>
  );
}
