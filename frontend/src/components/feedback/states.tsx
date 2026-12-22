import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError, errorMessage } from '@/api/errors';
import { Button } from '@/components/ui/button';
import { AlertIcon, EmptyIcon, InfoIcon, PermissionIcon, RefreshIcon, SuccessIcon, WarningIcon, WaitingIcon } from '@/constants/icons';
import { cn } from '@/utils/cn';

/** Centered message used inside cards and pages (empty, error, unavailable, denied). */
function StateBlock({ icon, title, children, action, tone = 'neutral', className, role }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode; tone?: 'neutral' | 'danger' | 'info'; className?: string; role?: 'alert' | 'status' }) {
  const toneClass = { neutral: 'text-muted-foreground', danger: 'text-danger', info: 'text-info' }[tone];
  return (
    <div role={role} className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <div className={cn('mb-3 [&_svg]:size-8', toneClass)} aria-hidden="true">
        {icon}
      </div>
      <p className="text-sm font-medium text-foreground-secondary">{title}</p>
      {children && <div className="mt-1 max-w-md text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function EmptyState({ title, description, action, icon, className }: { title: string; description?: ReactNode; action?: ReactNode; icon?: ReactNode; className?: string }) {
  return (
    <StateBlock icon={icon ?? <EmptyIcon />} title={title} action={action} className={className} role="status">
      {description}
    </StateBlock>
  );
}

export function ErrorState({ error, onRetry, title = 'Could not load this', className }: { error: unknown; onRetry?: () => void; title?: string; className?: string }) {
  const requestId = error instanceof ApiError ? error.requestId : undefined;
  if (error instanceof ApiError && error.status === 403) return <AccessDenied className={className} />;
  if (error instanceof ApiError && error.status === 404) {
    return (
      <StateBlock icon={<AlertIcon />} title="Not found" className={className} role="alert">
        This record does not exist in your organisation, or it was deleted.
      </StateBlock>
    );
  }
  return (
    <StateBlock
      icon={<WarningIcon />}
      tone="danger"
      title={title}
      className={className}
      role="alert"
      action={onRetry && (
        <Button variant="secondary" icon={<RefreshIcon />} onClick={onRetry}>
          Try again
        </Button>
      )}
    >
      <p>{errorMessage(error)}</p>
      {requestId && <p className="mt-2 text-xs">Reference: <span className="font-mono">{requestId}</span></p>}
    </StateBlock>
  );
}

export function AccessDenied({ className }: { className?: string }) {
  return (
    <StateBlock icon={<PermissionIcon />} title="You do not have access to this" className={className} role="alert">
      Your role does not include this permission. Ask an administrator of your organisation in Correm Suite if you need it.
    </StateBlock>
  );
}

/**
 * For features the backend does not offer yet. It never pretends the feature
 * works: it says what is missing and, where possible, where to go instead.
 */
export function NotAvailable({ feature, reason, alternatives, className }: { feature: string; reason?: ReactNode; alternatives?: { label: string; to: string }[]; className?: string }) {
  return (
    <StateBlock
      icon={<WaitingIcon />}
      tone="info"
      title={`${feature} is not available yet`}
      className={className}
      role="status"
      action={alternatives?.map((a) => (
        <Button key={a.to} variant="secondary" asChild>
          <Link to={a.to}>{a.label}</Link>
        </Button>
      ))}
    >
      {reason ?? 'This part of CORREM BOOKS has not been built in the backend yet, so nothing is shown here rather than placeholder data.'}
    </StateBlock>
  );
}

/** Inline message inside forms and cards. */
export function InlineAlert({ tone = 'info', title, children, className }: { tone?: 'info' | 'success' | 'warning' | 'danger'; title?: string; children?: ReactNode; className?: string }) {
  // Checklist 21.1: white box, faint border and a 3px bar in the variant colour, 28px tinted icon tile.
  const box = {
    info: 'border-accent/25 shadow-[inset_3px_0_0_var(--accent)]',
    success: 'border-success/25 shadow-[inset_3px_0_0_var(--success)]',
    warning: 'border-warning/30 shadow-[inset_3px_0_0_var(--warning)]',
    danger: 'border-danger/30 shadow-[inset_3px_0_0_var(--danger)]',
  }[tone];
  const tile = { info: 'bg-accent-soft text-accent', success: 'bg-success-soft text-success', warning: 'bg-warning-soft text-warning', danger: 'bg-danger-soft text-danger' }[tone];
  const Icon = { info: InfoIcon, success: SuccessIcon, warning: WarningIcon, danger: AlertIcon }[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('flex items-start gap-3 rounded-lg border bg-surface px-4 py-3 text-sm', box, className)}>
      <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-md', tile)} aria-hidden="true">
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 pt-1 leading-relaxed text-foreground-secondary [&_strong]:font-semibold [&_strong]:text-foreground">
        {title && <p className="font-semibold text-foreground">{title}</p>}
        {children}
      </div>
    </div>
  );
}
