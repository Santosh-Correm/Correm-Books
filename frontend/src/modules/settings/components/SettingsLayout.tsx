import type { ReactNode } from 'react';
import { NavLink } from 'react-router';
import { useSession } from '@/app/providers/session';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { cn } from '@/utils/cn';
import { SETTINGS_SECTIONS } from '../sections';

/** Settings page frame (Zoho-style): section list on the left, the section's page on the right. */
export function SettingsLayout({ title, description, actions, children }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const { can } = useSession();
  const sections = SETTINGS_SECTIONS.filter((s) => !s.permission || can(s.permission[0], s.permission[1]));
  return (
    <PageContainer>
      <PageHeader title={title} description={description} actions={actions} breadcrumbs={[{ label: 'Settings', to: can('settings', 'view') ? '/settings' : undefined }, { label: title }]} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="lg:sticky lg:top-[calc(var(--header-height)+1.5rem)] lg:self-start">
          <ul className="flex gap-1 overflow-x-auto rounded-lg border border-border bg-surface p-2 scrollbar-thin lg:flex-col">
            {sections.map((s) => (
              <li key={s.to}>
                <NavLink
                  to={s.to}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm whitespace-nowrap text-foreground-secondary hover:bg-surface-hover hover:text-foreground',
                      isActive && 'bg-surface-hover font-medium text-accent',
                    )
                  }
                >
                  <s.icon className="size-4 shrink-0" aria-hidden="true" />
                  {s.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0">{children}</div>
      </div>
    </PageContainer>
  );
}
