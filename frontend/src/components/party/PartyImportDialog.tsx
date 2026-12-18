import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { asApiError } from '@/api/errors';
import { InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { CsvError, csvRecords } from '@/utils/csv';
import type { PartyBody, PartyConfig } from './types';

const MAX_BYTES = 2 * 1024 * 1024;

/** One CSV row (the same columns as the export file) → create body. */
function rowToBody(r: Record<string, string>, config: PartyConfig): PartyBody {
  const v = (k: string) => (r[k] ?? '').trim() || null;
  const billing = v('billingLine1')
    ? [{ kind: 'billing' as const, attention: null, line1: v('billingLine1') ?? '', line2: null, city: v('billingCity'), stateCode: v('billingState'), postalCode: v('billingPostalCode'), country: 'IN', phone: null, isDefault: true }]
    : [];
  return {
    ...(config.kind === 'customer' ? { customerType: (v('customerType') ?? 'business') as 'business' | 'individual', creditLimit: v('creditLimit') } : {}),
    displayName: v('displayName') ?? '',
    salutation: null, firstName: v('firstName'), lastName: v('lastName'), companyName: v('companyName'),
    email: v('email'), phone: v('phone'), mobile: v('mobile'), website: v('website'),
    gstTreatment: (v('gstTreatment') ?? '') as PartyBody['gstTreatment'],
    gstin: v('gstin')?.toUpperCase() ?? null, pan: v('pan')?.toUpperCase() ?? null, state: v(config.stateColumn),
    paymentTermDays: v('paymentTermDays') === null ? null : Number(v('paymentTermDays')),
    openingBalance: v('openingBalance') ?? '0', openingBalanceDate: v('openingBalanceDate'),
    notes: v('notes'), addresses: billing, contactPersons: [],
  };
}

/**
 * CSV import, all-or-nothing on the backend: every row is validated and nothing
 * is created if any row fails. Uses the export file's columns, so an export can
 * be edited and imported again.
 */
export function PartyImportDialog({ config, open, onOpenChange }: { config: PartyConfig; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [rows, setRows] = useState<PartyBody[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const reset = () => { setRows(null); setFileName(''); setProblem(null); };
  const run = useMutation({
    mutationFn: (r: PartyBody[]) => config.api.importRows(r),
    onSuccess: (res) => {
      notify.success(`${String(res.created)} ${config.plural.toLowerCase()} imported`);
      void qc.invalidateQueries({ queryKey: [config.resource] });
      reset();
      onOpenChange(false);
    },
    onError: (err) => {
      const e = asApiError(err);
      const issues = e.fieldIssues.slice(0, 5).map((i) => {
        const m = /rows\.(\d+)\.(\w+)/.exec(i.path ?? '');
        return m ? `Row ${String(Number(m[1]) + 2)}, ${m[2] ?? ''}: ${i.message}` : i.message;
      });
      setProblem(issues.length > 0 ? `Nothing was imported. ${issues.join(' · ')}` : `Nothing was imported. ${e.message}`);
    },
  });

  const onFile = async (file: File | undefined) => {
    reset();
    if (!file) return;
    setFileName(file.name);
    if (file.size > MAX_BYTES) { setProblem('The file is larger than 2 MB.'); return; }
    try {
      const { headers, records } = csvRecords(await file.text());
      if (!headers.includes('displayName') || !headers.includes('gstTreatment')) { setProblem('The file needs the columns displayName and gstTreatment (use an exported file as the template).'); return; }
      if (records.length === 0) { setProblem('The file has no rows.'); return; }
      const badDays = records.findIndex((r) => (r.paymentTermDays ?? '') !== '' && !/^\d{1,4}$/.test(r.paymentTermDays ?? ''));
      if (badDays >= 0) { setProblem(`Row ${String(badDays + 2)}: paymentTermDays must be a whole number of days.`); return; }
      setRows(records.map((r) => rowToBody(r, config)));
    } catch (e) {
      setProblem(e instanceof CsvError ? `Line ${String(e.line)}: ${e.message}` : 'The file could not be read as CSV.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}>
      <DialogContent
        title={`Import ${config.plural.toLowerCase()}`}
        description="Upload a CSV file with up to 1,000 rows. Every row is checked first; if any row has a problem, nothing is imported."
        footer={
          <>
            <Button variant="outline" onClick={() => { onOpenChange(false); }}>Cancel</Button>
            <Button disabled={!rows} loading={run.isPending} onClick={() => { if (rows) run.mutate(rows); }}>
              Import {rows ? `${String(rows.length)} ${rows.length === 1 ? 'row' : 'rows'}` : ''}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="import-file">CSV file</Label>
            <input
              id="import-file"
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void onFile(e.target.files?.[0])}
              className="text-sm text-foreground file:mr-3 file:rounded-md file:border file:border-border file:bg-surface file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground hover:file:bg-surface-hover"
            />
          </div>
          <p className="text-sm text-muted-foreground">
            Columns: displayName, gstTreatment (e.g. registered_business, consumer), and optionally companyName, email, phone, mobile, gstin, pan, {config.stateColumn}, paymentTermDays,
            {config.kind === 'customer' ? ' creditLimit,' : ''} openingBalance, openingBalanceDate, billingLine1, billingCity, billingState, billingPostalCode. Export your {config.plural.toLowerCase()} to get a template.
          </p>
          {rows && !problem && <InlineAlert tone="info">{fileName}: {rows.length} {rows.length === 1 ? 'row' : 'rows'} ready to import.</InlineAlert>}
          {problem && <InlineAlert tone="danger" title="Cannot import">{problem}</InlineAlert>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
