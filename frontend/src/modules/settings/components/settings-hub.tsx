import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { Badge } from '@/components/ui/badge';
import { ChevronRight, ExternalLinkIcon } from '@/constants/icons';
import { cn } from '@/utils/cn';
import type { Permission } from '@/utils/permissions';
import { SETTINGS_SECTIONS } from '../sections';

const ELSEWHERE: { label: string; text: string; to?: string; permission?: Permission; status: 'elsewhere' | 'unavailable' }[] = [
  { label: 'Users and roles', text: 'People, roles and seats are managed in Correm Suite. Your own permissions and sessions are under Security.', to: '/security', status: 'elsewhere' },
  { label: 'Taxes', text: 'GST rates and the GST summary live in GST & Tax.', to: '/gst/tax-rates', permission: ['gst', 'view'], status: 'elsewhere' },
  { label: 'Currencies and exchange rates', text: 'Only the base currency (INR) is supported; there is no currency API yet.', status: 'unavailable' },
  { label: 'PDF templates and branding', text: 'Document templates and logos have no backend API yet.', status: 'unavailable' },
  { label: 'Email templates and reminders', text: 'Email delivery and payment reminders are not built yet.', status: 'unavailable' },
];

/**
 * The settings sections (only those the user may open), then what lives elsewhere or is not built.
 * Shown on the Settings page and in the Settings popup of the account menu, so both stay the same.
 * `onNavigate` lets the popup close itself when a link is followed.
 */
export function SettingsHub({ variant = 'page', onNavigate }: { variant?: 'page' | 'popup'; onNavigate?: () => void }) {
  const { can } = useSession();
  const sections = SETTINGS_SECTIONS.filter((s) => !s.permission || can(s.permission[0], s.permission[1]));
  const popup = variant === 'popup';
  return (
    <>
      <h2 className="sr-only">Sections</h2>
      <ul className={cn('grid grid-cols-1 gap-4', popup ? 'sm:grid-cols-2' : 'md:grid-cols-2 xl:grid-cols-3')}>
        {sections.map((s) => (
          <li key={s.to}>
            <Link
              to={s.to}
              onClick={onNavigate}
              className={cn(
                'flex h-full items-start gap-4 rounded-lg border border-border bg-surface transition-colors hover:border-accent hover:bg-surface-hover',
                popup ? 'p-4' : 'p-5',
              )}
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent" aria-hidden="true">
                <s.icon className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-foreground">{s.label}</span>
                <span className="mt-1 block text-sm text-muted-foreground">{s.description}</span>
              </span>
              <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>

      <section aria-labelledby={`elsewhere-${variant}`} className={cn('rounded-lg border border-border bg-surface', popup ? 'mt-5 p-4' : 'mt-8 p-5')}>
        <h2 id={`elsewhere-${variant}`} className="font-semibold text-foreground">Managed elsewhere or not available yet</h2>
        <p className="mt-1 text-sm text-muted-foreground">Shown so you know where to look; nothing here pretends to work.</p>
        <ul className="mt-2 divide-y divide-border">
          {ELSEWHERE.map((e) => (
            <li key={e.label} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-foreground">{e.label}</p>
                <p className="text-sm text-muted-foreground">{e.text}</p>
              </div>
              {e.status === 'unavailable' ? (
                <Badge tone="neutral">Not available yet</Badge>
              ) : (
                e.to &&
                (!e.permission || can(e.permission[0], e.permission[1])) && (
                  <Link to={e.to} onClick={onNavigate} className="inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline">
                    Open <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
                  </Link>
                )
              )}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
