import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import { api, unwrap, unwrapEmpty } from '@/api/client';
import { asApiError } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/app/providers/session';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { useOrganisationSettings, usePaymentTerms } from '@/components/forms/entity-selects';
import { FormField } from '@/components/forms/form-field';
import { applyServerErrors } from '@/components/forms/server-errors';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { AddIcon, CalendarIcon, DeleteIcon, EditIcon } from '@/constants/icons';
import { SettingsLayout } from '../components/SettingsLayout';

type PaymentTerm = components['schemas']['PaymentTerm'];
const KEY = ['settings', 'payment-terms'] as const;

const schema = z.object({
  name: z.string().trim().min(1, 'Enter a name, e.g. Net 30').max(100, 'At most 100 characters'),
  days: z.string().trim().regex(/^\d{1,4}$/, 'Enter the number of days (0–3650)').refine((v) => Number(v) <= 3650, 'At most 3650 days'),
});
type Values = z.infer<typeof schema>;

/** Payment terms: list, add, change and remove (GET/POST/PUT/DELETE /settings/payment-terms). */
export default function PaymentTermsPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const terms = usePaymentTerms();
  const org = useOrganisationSettings();
  const canEdit = can('settings', 'edit');
  const [editing, setEditing] = useState<PaymentTerm | 'new' | null>(null);
  const [removing, setRemoving] = useState<PaymentTerm | null>(null);
  const defaultId = org.data?.defaultPaymentTermId ?? null;
  const sorted = [...(terms.data ?? [])].sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));

  const remove = useMutation({
    mutationFn: (t: PaymentTerm) => unwrapEmpty(api.DELETE('/api/v1/settings/payment-terms/{id}', { params: { path: { id: t.id } } })),
    onSuccess: (_d, t) => {
      qc.setQueryData<PaymentTerm[]>(KEY, (list) => list?.filter((x) => x.id !== t.id));
      void qc.invalidateQueries({ queryKey: KEY });
      notify.success('Payment term removed', t.name);
      setRemoving(null);
    },
    onError: (err) => {
      notify.error(err, 'Could not remove the payment term');
      setRemoving(null);
    },
  });

  return (
    <SettingsLayout
      title="Payment terms"
      description="Credit periods you offer customers and accept from vendors. The due date of a document is its date plus the term's days."
      actions={canEdit && <Button icon={<AddIcon />} onClick={() => { setEditing('new'); }}>New payment term</Button>}
    >
      <Card>
        <CardHeader
          title="Terms"
          description={
            <>
              The default term is chosen in the <Link to="/settings/organisation" className="text-accent underline underline-offset-2 hover:decoration-2">organisation profile</Link>.
            </>
          }
        />
        {terms.isPending && <div className="space-y-2 px-5 pb-5"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /></div>}
        {terms.error && <ErrorState error={terms.error} onRetry={() => void terms.refetch()} />}
        {terms.data?.length === 0 && (
          <EmptyState
            icon={<CalendarIcon />}
            title="No payment terms yet"
            description="Add terms such as Net 15 or Net 30 to set due dates automatically."
            action={canEdit && <Button icon={<AddIcon />} onClick={() => { setEditing('new'); }}>New payment term</Button>}
          />
        )}
        {sorted.length > 0 && (
          <Table caption="Payment terms">
            <THead>
              <TR>
                <TH>Name</TH>
                <TH numeric>Days</TH>
                {canEdit && <TH><span className="sr-only">Actions</span></TH>}
              </TR>
            </THead>
            <TBody>
              {sorted.map((t) => (
                <TR key={t.id}>
                  <TD className="font-medium">
                    {t.name}
                    {t.id === defaultId && <Badge tone="accent" className="ml-2">Default</Badge>}
                  </TD>
                  <TD numeric>{t.days === 0 ? 'Due on receipt' : t.days}</TD>
                  {canEdit && (
                    <TD className="text-right whitespace-nowrap">
                      <Button variant="ghost" size="sm" icon={<EditIcon />} onClick={() => { setEditing(t); }} aria-label={`Edit ${t.name}`}>
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<DeleteIcon />}
                        className="text-danger hover:text-danger"
                        onClick={() => { setRemoving(t); }}
                        disabled={t.id === defaultId}
                        title={t.id === defaultId ? 'Choose another default term first' : undefined}
                        aria-label={`Remove ${t.name}`}
                      >
                        Remove
                      </Button>
                    </TD>
                  )}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      {!canEdit && <InlineAlert tone="info" className="mt-4">Your role can view payment terms but not change them.</InlineAlert>}

      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        {editing !== null && <TermDialog key={editing === 'new' ? 'new' : editing.id} term={editing === 'new' ? null : editing} onDone={() => { setEditing(null); }} />}
      </Dialog>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => { if (!o) setRemoving(null); }}
        title={`Remove ${removing?.name ?? 'this payment term'}?`}
        description="Documents and contacts store the number of days, so nothing that already uses this term changes. It will no longer be offered as a choice."
        confirmLabel="Remove term"
        pending={remove.isPending}
        onConfirm={() => { if (removing) remove.mutate(removing); }}
      />
    </SettingsLayout>
  );
}

function TermDialog({ term, onDone }: { term: PaymentTerm | null; onDone: () => void }) {
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, setError, formState } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: term?.name ?? '', days: term ? String(term.days) : '' },
    mode: 'onTouched',
  });
  const save = useMutation({
    mutationFn: (v: Values) => {
      const body = { name: v.name.trim(), days: Number(v.days) };
      return term ? unwrap(api.PUT('/api/v1/settings/payment-terms/{id}', { params: { path: { id: term.id } }, body })) : unwrap(api.POST('/api/v1/settings/payment-terms', { body }));
    },
    onSuccess: (saved) => {
      qc.setQueryData<PaymentTerm[]>(KEY, (list) => (term ? list?.map((x) => (x.id === saved.id ? saved : x)) : [...(list ?? []), saved]));
      void qc.invalidateQueries({ queryKey: KEY });
      notify.success(term ? 'Payment term saved' : 'Payment term added', saved.name);
      onDone();
    },
    onError: (err) => {
      const e = asApiError(err);
      const n = applyServerErrors(err, setError);
      setFormError(n > 0 ? 'Some details need attention.' : e.status === 409 ? `${e.message} Choose another name.` : e.message);
    },
  });
  const formId = 'payment-term-form';
  return (
    <DialogContent
      title={term ? `Edit ${term.name}` : 'New payment term'}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onDone} disabled={save.isPending}>Cancel</Button>
          <Button type="submit" form={formId} loading={save.isPending}>{term ? 'Save' : 'Add term'}</Button>
        </>
      }
    >
      <form id={formId} noValidate className="space-y-4" onSubmit={(e) => void handleSubmit((v) => { setFormError(null); save.mutate(v); })(e)}>
        {formError && <InlineAlert tone="danger" title="Not saved">{formError}</InlineAlert>}
        <FormField label="Name" required error={formState.errors.name?.message}>{(f) => <Input {...f} {...register('name')} placeholder="Net 30" autoComplete="off" />}</FormField>
        <FormField label="Days" required error={formState.errors.days?.message} hint="0 means due on receipt.">{(f) => <Input {...f} {...register('days')} inputMode="numeric" autoComplete="off" />}</FormField>
      </form>
    </DialogContent>
  );
}
