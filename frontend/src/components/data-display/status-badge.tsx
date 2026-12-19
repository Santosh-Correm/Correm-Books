import { Badge } from '@/components/ui/badge';
import { DraftIcon, ErrorIcon, PendingIcon, ReverseIcon, SuccessIcon, VoidIcon, WarningIcon, SendIcon, LockIcon } from '@/constants/icons';

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent';

const STATUS: Record<string, { tone: Tone; label?: string; icon: typeof DraftIcon }> = {
  draft: { tone: 'neutral', icon: DraftIcon },
  sent: { tone: 'info', icon: SendIcon },
  open: { tone: 'info', icon: PendingIcon },
  issued: { tone: 'info', icon: SendIcon },
  confirmed: { tone: 'info', icon: PendingIcon },
  submitted: { tone: 'info', icon: PendingIcon },
  pending: { tone: 'info', icon: PendingIcon },
  in_progress: { tone: 'info', icon: PendingIcon, label: 'In progress' },
  // Transfer orders: goods left the source warehouse and have not arrived yet.
  in_transit: { tone: 'info', icon: PendingIcon, label: 'In transit' },
  partially_paid: { tone: 'warning', icon: PendingIcon, label: 'Partially paid' },
  partially_invoiced: { tone: 'warning', icon: PendingIcon, label: 'Partially invoiced' },
  partially_billed: { tone: 'warning', icon: PendingIcon, label: 'Partially billed' },
  partially_applied: { tone: 'warning', icon: PendingIcon, label: 'Partially applied' },
  overdue: { tone: 'danger', icon: WarningIcon },
  expired: { tone: 'warning', icon: WarningIcon },
  // Recurring profiles: no documents are made while stopped.
  stopped: { tone: 'warning', icon: VoidIcon },
  // Goods sent back (delivery challan, purchase return).
  returned: { tone: 'info', icon: ReverseIcon },
  rejected: { tone: 'danger', icon: ErrorIcon },
  declined: { tone: 'danger', icon: ErrorIcon },
  paid: { tone: 'success', icon: SuccessIcon },
  approved: { tone: 'success', icon: SuccessIcon },
  accepted: { tone: 'success', icon: SuccessIcon },
  converted: { tone: 'success', icon: SuccessIcon },
  invoiced: { tone: 'success', icon: SuccessIcon },
  billed: { tone: 'success', icon: SuccessIcon },
  closed: { tone: 'success', icon: SuccessIcon },
  applied: { tone: 'success', icon: SuccessIcon },
  delivered: { tone: 'success', icon: SuccessIcon },
  credited: { tone: 'success', icon: SuccessIcon },
  reimbursed: { tone: 'success', icon: SuccessIcon },
  completed: { tone: 'success', icon: SuccessIcon },
  reconciled: { tone: 'success', icon: SuccessIcon },
  matched: { tone: 'success', icon: SuccessIcon },
  categorized: { tone: 'success', icon: SuccessIcon },
  active: { tone: 'success', icon: SuccessIcon },
  posted: { tone: 'success', icon: SuccessIcon },
  adjusted: { tone: 'success', icon: SuccessIcon },
  transferred: { tone: 'success', icon: SuccessIcon },
  inactive: { tone: 'neutral', icon: VoidIcon },
  excluded: { tone: 'neutral', icon: VoidIcon },
  void: { tone: 'neutral', icon: VoidIcon },
  voided: { tone: 'neutral', icon: VoidIcon },
  reversed: { tone: 'neutral', icon: VoidIcon },
  locked: { tone: 'neutral', icon: LockIcon },
  not_invoiced: { tone: 'neutral', icon: DraftIcon, label: 'Not invoiced' },
  not_billed: { tone: 'neutral', icon: DraftIcon, label: 'Not billed' },
  unbilled: { tone: 'neutral', icon: DraftIcon },
};

export function statusLabel(status: string): string {
  return STATUS[status]?.label ?? status.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/** Status pill: colour, icon and words together (never colour alone). */
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const s = STATUS[status] ?? { tone: 'neutral' as Tone, icon: DraftIcon };
  const Icon = s.icon;
  return (
    <Badge tone={s.tone}>
      <Icon aria-hidden="true" />
      {label ?? statusLabel(status)}
    </Badge>
  );
}

/** Document status, showing "Overdue" for open documents past their due date. */
export function DocumentStatus({ status, overdue }: { status: string; overdue?: boolean }) {
  if (overdue && (status === 'approved' || status === 'open' || status === 'partially_paid' || status === 'sent')) return <StatusBadge status="overdue" label={`Overdue${status === 'partially_paid' ? ' · part paid' : ''}`} />;
  return <StatusBadge status={status} />;
}
