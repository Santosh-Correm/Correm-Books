import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { api, unwrap } from '@/api/client';
import { asApiError } from '@/api/errors';
import type { components, paths } from '@/api/schema';
import { useSession } from '@/app/providers/session';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormField } from '@/components/forms/form-field';
import { applyServerErrors } from '@/components/forms/server-errors';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { EditIcon } from '@/constants/icons';
import { SettingsLayout } from '../components/SettingsLayout';
import { DOCUMENT_TYPE_LABELS } from '../sections';

type NumberSeries = components['schemas']['NumberSeries'];
type SeriesPath = paths['/api/v1/settings/number-series/{documentType}']['put']['parameters']['path']['documentType'];
const KEY = ['settings', 'number-series'] as const;

const schema = z.object({
  prefix: z.string().trim().regex(/^[A-Za-z0-9/_-]{0,20}$/, 'Up to 20 letters, digits, / _ or -'),
  nextNumber: z.string().trim().regex(/^[1-9]\d{0,8}$/, 'A whole number from 1 to 999,999,999'),
  padding: z.string().trim().regex(/^(?:[1-9]|1[0-2])$/, 'Between 1 and 12 digits'),
});
type Values = z.infer<typeof schema>;

const label = (t: string) => DOCUMENT_TYPE_LABELS[t] ?? t.replace(/_/g, ' ');

/** Document numbering: GET /settings/number-series and PUT per document type. */
export default function NumberingPage() {
  const { can } = useSession();
  const q = useQuery({ queryKey: KEY, queryFn: ({ signal }) => unwrap(api.GET('/api/v1/settings/number-series', { signal })) });
  const [editing, setEditing] = useState<NumberSeries | null>(null);
  const canEdit = can('settings', 'edit');

  return (
    <SettingsLayout title="Numbering" description="Each document type takes its number from a series: prefix, then the next number padded with zeros.">
      <Card>
        <CardHeader title="Number series" description="New documents use the next number; documents already created keep theirs." />
        {q.isPending && <div className="space-y-2 px-5 pb-5"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /></div>}
        {q.error && <ErrorState error={q.error} onRetry={() => void q.refetch()} />}
        {q.data?.length === 0 && <EmptyState title="No number series yet" description="A series is created automatically the first time a document of that type is numbered." />}
        {q.data && q.data.length > 0 && (
          <Table caption="Document number series">
            <THead>
              <TR>
                <TH>Document</TH>
                <TH>Prefix</TH>
                <TH numeric>Next number</TH>
                <TH numeric>Digits</TH>
                <TH>Next document will be</TH>
                {canEdit && <TH><span className="sr-only">Actions</span></TH>}
              </TR>
            </THead>
            <TBody>
              {q.data.map((s) => (
                <TR key={s.documentType}>
                  <TD className="font-medium">{label(s.documentType)}</TD>
                  <TD className="font-mono text-xs">{s.prefix || <span className="font-sans text-muted-foreground">None</span>}</TD>
                  <TD numeric>{s.nextNumber}</TD>
                  <TD numeric>{s.padding}</TD>
                  <TD className="font-mono text-xs">{s.preview}</TD>
                  {canEdit && (
                    <TD className="text-right">
                      <Button variant="ghost" size="sm" icon={<EditIcon />} onClick={() => { setEditing(s); }} aria-label={`Edit the ${label(s.documentType).toLowerCase()} series`}>
                        Edit
                      </Button>
                    </TD>
                  )}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      {!canEdit && <InlineAlert tone="info" className="mt-4">Your role can view numbering but not change it.</InlineAlert>}
      <Dialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        {editing && <EditSeriesDialog key={editing.documentType} series={editing} onDone={() => { setEditing(null); }} />}
      </Dialog>
    </SettingsLayout>
  );
}

function EditSeriesDialog({ series, onDone }: { series: NumberSeries; onDone: () => void }) {
  const qc = useQueryClient();
  const [error, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, control, setError, formState } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { prefix: series.prefix, nextNumber: String(series.nextNumber), padding: String(series.padding) },
    mode: 'onTouched',
  });
  const [prefix, nextNumber, padding] = useWatch({ control, name: ['prefix', 'nextNumber', 'padding'] });
  const previewOk = /^[1-9]\d{0,8}$/.test(nextNumber.trim()) && /^(?:[1-9]|1[0-2])$/.test(padding.trim());
  const preview = previewOk ? `${prefix.trim()}${nextNumber.trim().padStart(Number(padding), '0')}` : '—';

  const save = useMutation({
    mutationFn: (v: Values) =>
      unwrap(
        api.PUT('/api/v1/settings/number-series/{documentType}', {
          params: { path: { documentType: series.documentType as SeriesPath } },
          body: { prefix: v.prefix.trim(), nextNumber: Number(v.nextNumber), padding: Number(v.padding) },
        }),
      ),
    onSuccess: (data) => {
      qc.setQueryData<NumberSeries[]>(KEY, (list) => list?.map((s) => (s.documentType === data.documentType ? data : s)));
      void qc.invalidateQueries({ queryKey: KEY });
      notify.success(`${label(series.documentType)} numbering saved`, `Next: ${data.preview}`);
      onDone();
    },
    onError: (err) => {
      const n = applyServerErrors(err, setError);
      setFormError(n > 0 ? 'Some details need attention.' : asApiError(err).message);
    },
  });

  const formId = `series-${series.documentType}`;
  return (
    <DialogContent
      title={`${label(series.documentType)} numbering`}
      description="Changes apply to documents created from now on."
      footer={
        <>
          <Button variant="secondary" onClick={onDone} disabled={save.isPending}>Cancel</Button>
          <Button type="submit" form={formId} loading={save.isPending}>Save</Button>
        </>
      }
    >
      <form id={formId} noValidate className="space-y-4" onSubmit={(e) => void handleSubmit((v) => { setFormError(null); save.mutate(v); })(e)}>
        {error && <InlineAlert tone="danger" title="Not saved">{error}</InlineAlert>}
        <FormField label="Prefix" error={formState.errors.prefix?.message} hint="Letters, digits, / _ or -, up to 20. Leave empty for numbers only.">
          {(f) => <Input {...f} {...register('prefix')} className="font-mono" autoComplete="off" />}
        </FormField>
        <div className="grid grid-cols-2 gap-4">
          <FormField label="Next number" required error={formState.errors.nextNumber?.message}>
            {(f) => <Input {...f} {...register('nextNumber')} inputMode="numeric" autoComplete="off" />}
          </FormField>
          <FormField label="Digits" required error={formState.errors.padding?.message} hint="Padded with zeros.">
            {(f) => <Input {...f} {...register('padding')} inputMode="numeric" autoComplete="off" />}
          </FormField>
        </div>
        <p className="rounded-md border border-border bg-surface-muted px-3 py-2 text-sm text-foreground-secondary" aria-live="polite">
          Preview of the next number: <span className="font-mono font-medium text-foreground">{preview}</span>
        </p>
        <InlineAlert tone="warning">Setting the next number lower than one already used can produce duplicate document numbers.</InlineAlert>
      </form>
    </DialogContent>
  );
}
