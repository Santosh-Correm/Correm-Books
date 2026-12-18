import { Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ChevronRight } from '@/constants/icons';
import { usePageTitle } from '@/hooks/use-page-title';
import { cn } from '@/utils/cn';

export interface Crumb {
  label: string;
  to?: string;
}

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  if (items.length === 0) return null;
  return (
    <nav aria-label="Breadcrumb" className="mb-2">
      <ol className="flex flex-wrap items-center gap-1 text-[13px] text-muted-foreground">
        {items.map((c, i) => (
          <li key={`${c.label}-${String(i)}`} className="flex items-center gap-1">
            {i > 0 && <ChevronRight className="size-3.5" aria-hidden="true" />}
            {c.to && i < items.length - 1 ? (
              <Link to={c.to} className="hover:text-foreground hover:underline">
                {c.label}
              </Link>
            ) : (
              <span aria-current={i === items.length - 1 ? 'page' : undefined}>{c.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Content area with HRMS spacing (40 px sides on desktop). */
export function PageContainer({ children, className, width = 'wide' }: { children: ReactNode; className?: string; width?: 'wide' | 'narrow' | 'form' }) {
  const max = { wide: 'max-w-[1440px]', narrow: 'max-w-5xl', form: 'max-w-4xl' }[width];
  return <div className={cn('mx-auto w-full px-4 py-6 sm:px-6 lg:px-10 lg:py-8', max, className)}>{children}</div>;
}

/**
 * Page title row: breadcrumbs, title (the page's h1, focus target after
 * navigation), optional description and status, actions on the right.
 */
export function PageHeader({ title, description, breadcrumbs, actions, status, documentTitle }: { title: ReactNode; description?: ReactNode; breadcrumbs?: Crumb[]; actions?: ReactNode; status?: ReactNode; documentTitle?: string }) {
  usePageTitle(documentTitle ?? (typeof title === 'string' ? title : undefined));
  return (
    <div className="mb-6">
      {breadcrumbs && <Breadcrumbs items={breadcrumbs} />}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 tabIndex={-1} className="text-2xl font-semibold tracking-tight text-foreground outline-none">
              {title}
            </h1>
            {status}
          </div>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 print-hidden">{actions}</div>}
      </div>
    </div>
  );
}

export function PageLoader() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center" role="status" aria-live="polite">
      <Loader2 className="size-6 animate-spin text-accent" aria-hidden="true" />
      <span className="sr-only">Loading</span>
    </div>
  );
}
