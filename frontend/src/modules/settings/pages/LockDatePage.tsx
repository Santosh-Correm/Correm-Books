import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { api, unwrap, unwrapPage } from '@/api/client';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { useOrganisationSettings } from '@/components/forms/entity-selects';
import { PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { HistoryIcon, LockIcon } from '@/constants/icons';
import { formatDate, formatDateTime, todayIso } from '@/utils/dates';
import { SettingsLayout } from '../components/SettingsLayout';

const TITLE = 'Transaction lock';
const EFFECT = 'No transaction dated on or before the lock date can be posted, edited or voided — invoices, bills, payments, credit notes, expenses, bank entries and journals alike — until the books are reopened.';

/** View, set and clear the lock date (PUT /settings/lock-date, needs accounting:approve), with its audit history. */
export default function LockDatePage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const org = useOrganisationSettings();
  const canChange = can('accounting', 'approve');
  const ids = { date: useId(), reason: useId(), reopen: useId() };
  const [lockDate, setLockDate] = useState('');
  const [reason, setReason] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [confirm, setConfirm] = useState<'lock' | 'reopen' | null>(null);
  const [problem, setProblem] = useState<{ form: 'lock' | 'reopen'; text: string } | null>(null);

  const history = useQueries({
    queries: (['books.locked', 'books.unlocked'] as const).map((action) => ({
      queryKey: ['audit-logs', 'list', { action, entityType: 'settings', pageSize: 10 }],
      queryFn: ({ signal }: { signal: AbortSignal }) => unwrapPage(api.GET('/api/v1/audit-logs', { params: { query: { action, entityType: 'settings', pageSize: 10 } }, signal })),
      enabled: can('audit', 'view'),
    })),
  });
  const events = history
    .flatMap((h) => h.data?.items ?? [])
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    .slice(0, 10);

  const mutation = useMutation({
    mutationFn: (body: { lockDate: string | null; reason: string }) => unwrap(api.PUT('/api/v1/settings/lock-date', { body })),
    onSuccess: (data, body) => {
      qc.setQueryData(['settings', 'organisation'], data);
      void qc.invalidateQueries({ queryKey: ['audit-logs'] });
      notify.success(body.lockDate ? `Books locked up to ${formatDate(body.lockDate)}` : 'Books reopened');
      setConfirm(null);
      setLockDate('');
      setReason('');
      setReopenReason('');
    },
    onError: (err, body) => {
      const e = asApiError(err);
      setConfirm(null);
      setProblem({
        form: body.lockDate ? 'lock' : 'reopen',
        text: e.code === 'CONCURRENT_UPDATE' ? 'The organisation settings changed while you were here. Reload the page and try again.' : e.message,
      });
    },
  });

  if (org.isPending) return <SettingsLayout title={TITLE}><PageLoader /></SettingsLayout>;
  if (org.error) return <SettingsLayout title={TITLE}><Card><ErrorState error={org.error} onRetry={() => void org.refetch()} /></Card></SettingsLayout>;
  const current = org.data.lockDate;

  const lockProblem = !lockDate
    ? 'Choose the date to lock the books up to.'
    : current && lockDate === current
      ? 'The books are already locked up to this date.'
      : reason.trim().length < 3
        ? 'Give a reason of at least 3 characters (it is kept in the audit log).'
        : null;
  const startLock = () => {
    setProblem(lockProblem ? { form: 'lock', text: lockProblem } : null);
    if (!lockProblem) setConfirm('lock');
  };
  const startReopen = () => {
    const short = reopenReason.trim().length < 3;
    setProblem(short ? { form: 'reopen', text: 'Give a reason of at least 3 characters (it is kept in the audit log).' } : null);
    if (!short) setConfirm('reopen');
  };

  return (
    <SettingsLayout title={TITLE} description="Close the books for a finished period so its figures cannot change.">
      <div className="space-y-6">
        <Card>
          <CardBody className="flex flex-wrap items-center gap-4 pt-5">
            <span className={current ? 'flex size-11 items-center justify-center rounded-full bg-warning-soft text-warning' : 'flex size-11 items-center justify-center rounded-full bg-success-soft text-success'} aria-hidden="true">
              <LockIcon className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-base font-semibold text-foreground">{current ? `Books are locked up to and including ${formatDate(current)}` : 'Books are open'}</p>
              <p className="text-sm text-muted-foreground">{current ? EFFECT : 'Transactions can be posted, edited and voided on any date. Lock a period after you have closed it.'}</p>
            </div>
          </CardBody>
        </Card>

        {!canChange && <InlineAlert tone="info">Setting or clearing the lock date needs the accounting approval permission, which your role does not have.</InlineAlert>}

        {canChange && (
          <Card>
            <CardHeader title={current ? 'Move the lock date' : 'Lock the books'} description={EFFECT} />
            <CardBody>
              <form
                noValidate
                className="grid grid-cols-1 gap-4 md:grid-cols-[12rem_minmax(0,1fr)]"
                onSubmit={(e) => { e.preventDefault(); startLock(); }}
              >
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.date} required>Lock up to</Label>
                  <Input id={ids.date} type="date" value={lockDate} onChange={(e) => { setLockDate(e.target.value); }} aria-required />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.reason} required>Reason</Label>
                  <Input id={ids.reason} value={reason} maxLength={500} onChange={(e) => { setReason(e.target.value); }} placeholder="e.g. FY 2025-26 closed and filed" aria-required />
                </div>
                {problem?.form === 'lock' && <InlineAlert tone="danger" className="md:col-span-2">{problem.text}</InlineAlert>}
                <div className="md:col-span-2">
                  <Button type="submit" icon={<LockIcon />}>{current ? 'Change lock date' : 'Lock books'}</Button>
                </div>
              </form>
            </CardBody>
          </Card>
        )}

        {canChange && current && (
          <Card>
            <CardHeader title="Reopen the books" description="Removes the lock date so earlier periods can be changed again. Every change is still recorded in the audit log." />
            <CardBody>
              <form noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); startReopen(); }}>
                <div className="flex max-w-xl flex-col gap-1.5">
                  <Label htmlFor={ids.reopen} required>Reason</Label>
                  <Textarea id={ids.reopen} value={reopenReason} maxLength={500} rows={2} onChange={(e) => { setReopenReason(e.target.value); }} placeholder="e.g. Correcting a bill posted to the wrong period" aria-required />
                </div>
                {problem?.form === 'reopen' && <InlineAlert tone="danger">{problem.text}</InlineAlert>}
                <Button type="submit" variant="destructive">Reopen books</Button>
              </form>
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title="History" description="Lock and reopen events from the audit log." action={can('audit', 'view') && <Link to="/security/audit-log?entityType=settings" className="text-sm font-medium text-accent hover:underline">Audit log</Link>} />
          <CardBody>
            {!can('audit', 'view') && <p className="text-sm text-muted-foreground">Your role cannot view the audit log.</p>}
            {can('audit', 'view') && history.some((h) => h.isPending) && <Skeleton className="h-16 w-full" />}
            {history.find((h) => h.error)?.error !== undefined && <ErrorState error={history.find((h) => h.error)?.error} />}
            {can('audit', 'view') && history.every((h) => h.data) && events.length === 0 && <EmptyState icon={<HistoryIcon />} title="The books have never been locked" className="py-6" />}
            {events.length > 0 && (
              <ol className="divide-y divide-border">
                {events.map((e) => {
                  const change = e.changes?.lockDate;
                  const to = typeof change?.to === 'string' ? change.to : null;
                  const from = typeof change?.from === 'string' ? change.from : null;
                  const why = typeof e.metadata?.reason === 'string' ? e.metadata.reason : null;
                  return (
                    <li key={e.id} className="py-3 text-sm">
                      <p className="font-medium text-foreground">
                        {e.action === 'books.locked' ? `Locked up to ${formatDate(to)}` : 'Reopened'}
                        {from && <span className="font-normal text-muted-foreground"> (was {formatDate(from)})</span>}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {e.actorName ?? e.actorType} · <time dateTime={e.occurredAt}>{formatDateTime(e.occurredAt)}</time>
                      </p>
                      {why && <p className="mt-1 text-foreground-secondary">Reason: {why}</p>}
                    </li>
                  );
                })}
              </ol>
            )}
          </CardBody>
        </Card>
      </div>

      <ConfirmDialog
        open={confirm === 'lock'}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title={`Lock the books up to ${formatDate(lockDate)}?`}
        tone="primary"
        description={
          <>
            <p>{EFFECT}</p>
            {current && lockDate < current && <p className="mt-2">This moves the lock date earlier than {formatDate(current)}, which reopens the days in between.</p>}
            {lockDate > todayIso() && <p className="mt-2 font-medium text-warning">This date is in the future: transactions dated today and up to {formatDate(lockDate)} will be blocked too.</p>}
            <p className="mt-2">Reason recorded: “{reason.trim()}”.</p>
          </>
        }
        confirmLabel="Lock books"
        pending={mutation.isPending}
        onConfirm={() => { mutation.mutate({ lockDate, reason: reason.trim() }); }}
      />
      <ConfirmDialog
        open={confirm === 'reopen'}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title="Reopen the books?"
        description={
          <>
            <p>The lock date {current ? formatDate(current) : ''} will be removed. Anyone with the right permissions can then post, edit or void transactions in periods that were closed.</p>
            <p className="mt-2">Reason recorded: “{reopenReason.trim()}”.</p>
          </>
        }
        confirmLabel="Reopen books"
        pending={mutation.isPending}
        onConfirm={() => { mutation.mutate({ lockDate: null, reason: reopenReason.trim() }); }}
      />
    </SettingsLayout>
  );
}
