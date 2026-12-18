import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { api, unwrap } from '@/api/client';
import { asApiError } from '@/api/errors';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormField } from '@/components/forms/form-field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { formatDate } from '@/utils/dates';
import { CsvError, parseCsv } from '@/utils/csv';
import { bankKeys, type BankAccount, type DateFormat, type StatementColumns, type StatementImportResult } from '../api';
import { DATE_FORMAT_EXAMPLE, DATE_FORMATS, guessColumns, guessDateFormat, MAX_CSV_CHARS, MAX_STATEMENT_ROWS, previewStatement } from '../statement-csv';

interface FileState {
  name: string;
  text: string;
  header: string[];
  data: string[][];
}

interface Mapping {
  date: string;
  description: string;
  reference: string;
  layout: 'split' | 'signed';
  withdrawal: string;
  deposit: string;
  amount: string;
  dateFormat: DateFormat | '';
}

const PREVIEW_ROWS = 15;

/**
 * Imports a CSV statement exported from net banking. The columns are mapped
 * here and every row is checked before sending; the backend checks again,
 * imports nothing if any row is invalid, and skips rows already imported.
 */
export function ImportStatementDialog({ account, open, onOpenChange, onImported }: { account: BankAccount; open: boolean; onOpenChange: (o: boolean) => void; onImported?: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <ImportFlow account={account} onClose={() => { onOpenChange(false); }} onImported={onImported} />}
    </Dialog>
  );
}

function ImportFlow({ account, onClose, onImported }: { account: BankAccount; onClose: () => void; onImported: (() => void) | undefined }) {
  const qc = useQueryClient();
  const fileId = useId();
  const [file, setFile] = useState<FileState | null>(null);
  const [map, setMap] = useState<Mapping | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [serverIssues, setServerIssues] = useState<string[]>([]);
  const [result, setResult] = useState<StatementImportResult | null>(null);

  const onFile = async (f: File | undefined) => {
    setFile(null); setMap(null); setProblem(null); setServerIssues([]); setResult(null);
    if (!f) return;
    let text: string;
    try {
      text = await f.text();
    } catch {
      setProblem('The file could not be read.');
      return;
    }
    if (text.length > MAX_CSV_CHARS) { setProblem('The file is larger than about 900 KB. Split the statement into shorter periods and import each file.'); return; }
    let table: string[][];
    try {
      table = parseCsv(text, MAX_STATEMENT_ROWS + 1);
    } catch (e) {
      setProblem(e instanceof CsvError ? `Line ${String(e.line)}: ${e.message}` : 'The file could not be read as CSV.');
      return;
    }
    const [head, ...data] = table;
    if (!head || data.length === 0) { setProblem('The file needs a header row and at least one statement row.'); return; }
    const header = head.map((h) => h.trim());
    const g = guessColumns(header);
    const dateCol = g.date ?? '';
    const dateIdx = header.indexOf(dateCol);
    const layout: Mapping['layout'] = g.withdrawal || g.deposit ? 'split' : g.amount ? 'signed' : 'split';
    setFile({ name: f.name, text, header, data });
    setMap({
      date: dateCol,
      description: g.description ?? '',
      reference: g.reference ?? '',
      layout,
      withdrawal: g.withdrawal ?? '',
      deposit: g.deposit ?? '',
      amount: g.amount ?? '',
      dateFormat: (dateIdx >= 0 ? guessDateFormat(data.map((r) => r[dateIdx] ?? '')) : undefined) ?? '',
    });
  };

  const columns: StatementColumns | null = useMemo(() => {
    if (!map || !map.date || !map.description || !map.dateFormat) return null;
    return {
      date: map.date,
      description: map.description,
      dateFormat: map.dateFormat,
      ...(map.reference ? { reference: map.reference } : {}),
      ...(map.layout === 'signed' ? (map.amount ? { amount: map.amount } : {}) : { ...(map.withdrawal ? { withdrawal: map.withdrawal } : {}), ...(map.deposit ? { deposit: map.deposit } : {}) }),
    };
  }, [map]);
  const preview = useMemo(() => (file && columns ? previewStatement(file.header, file.data, columns) : null), [file, columns]);
  const ready = !!preview && preview.missing.length === 0 && preview.errors.length === 0 && preview.ok > 0;

  const run = useMutation({
    mutationFn: () => {
      if (!file || !columns) throw new Error('Nothing to import');
      return unwrap(api.POST('/api/v1/bank-accounts/{accountId}/statements', { params: { path: { accountId: account.accountId } }, body: { fileName: file.name.slice(0, 200), csv: file.text, columns } }));
    },
    onSuccess: (r) => {
      setResult(r);
      void qc.invalidateQueries({ queryKey: bankKeys.lines });
      void qc.invalidateQueries({ queryKey: bankKeys.all });
      notify.success(`${String(r.importedRows)} statement line${r.importedRows === 1 ? '' : 's'} imported`);
    },
    onError: (err) => {
      const e = asApiError(err);
      setProblem(`Nothing was imported. ${e.message}`);
      setServerIssues(
        e.fieldIssues.slice(0, 20).map((i) => {
          const m = /rows\.(\d+)/.exec(i.path ?? '');
          return m ? `Row ${m[1] ?? ''}: ${i.message}` : i.message;
        }),
      );
    },
  });

  const set = (patch: Partial<Mapping>) => { setMap((m) => (m ? { ...m, ...patch } : m)); setServerIssues([]); setProblem(null); };
  const opts = file?.header ?? [];

  if (result) {
    const other = result.skippedRows;
    return (
      <DialogContent size="md" title="Statement imported" description={`${account.name}${file ? ` · ${file.name}` : ''}`} footer={<Button onClick={() => { onImported?.(); onClose(); }}>Review lines</Button>}>
        <dl className="grid grid-cols-2 gap-4 text-sm">
          <div><dt className="text-muted-foreground">Rows in the file</dt><dd className="text-lg font-semibold text-foreground">{result.totalRows}</dd></div>
          <div><dt className="text-muted-foreground">Imported</dt><dd className="text-lg font-semibold text-foreground">{result.importedRows}</dd></div>
          <div><dt className="text-muted-foreground">Already imported earlier (skipped)</dt><dd className="text-lg font-semibold text-foreground">{result.duplicateRows}</dd></div>
          <div><dt className="text-muted-foreground">Without an amount (skipped)</dt><dd className="text-lg font-semibold text-foreground">{other}</dd></div>
        </dl>
        <p className="mt-4 text-sm text-foreground-secondary">The new lines are waiting in “To review”. Match or categorise each one.</p>
      </DialogContent>
    );
  }

  return (
    <DialogContent
      size="xl"
      title={`Import a statement · ${account.name}`}
      description="Download the statement from your net banking as a CSV file and upload it here. CORREM BOOKS does not connect to banks: live bank feeds are not available."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={run.isPending}>Cancel</Button>
          <Button disabled={!ready} loading={run.isPending} onClick={() => { setProblem(null); setServerIssues([]); run.mutate(); }}>
            {preview && ready ? `Import ${String(preview.ok)} line${preview.ok === 1 ? '' : 's'}` : 'Import'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={fileId}>Statement file (CSV)</Label>
          <input
            id={fileId}
            type="file"
            accept=".csv,text/csv"
            aria-describedby={`${fileId}-hint`}
            onChange={(e) => void onFile(e.target.files?.[0])}
            className="text-sm text-foreground file:mr-3 file:rounded-md file:border file:border-border file:bg-surface file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground hover:file:bg-surface-hover"
          />
          <p id={`${fileId}-hint`} className="text-xs text-muted-foreground">
            A header row, then one row per transaction. Up to {MAX_STATEMENT_ROWS.toLocaleString('en-IN')} rows and about 900 KB. Rows already imported from an earlier or overlapping statement are skipped.
          </p>
        </div>

        {problem && (
          <InlineAlert tone="danger" title="Cannot import">
            {problem}
            {serverIssues.length > 0 && (
              <ul className="mt-1 list-disc pl-5">
                {serverIssues.map((s) => <li key={s}>{s}</li>)}
              </ul>
            )}
          </InlineAlert>
        )}

        {file && map && (
          <>
            <fieldset className="space-y-4">
              <legend className="mb-1 text-base font-semibold text-foreground">Columns</legend>
              <p className="text-sm text-muted-foreground">{file.name}: {file.data.length} row{file.data.length === 1 ? '' : 's'}. Check which column holds what.</p>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <ColumnSelect label="Date" required value={map.date} options={opts} onChange={(v) => { set({ date: v }); }} />
                <FormField label="Date format" required hint={map.dateFormat ? `e.g. ${DATE_FORMAT_EXAMPLE[map.dateFormat]}` : 'Choose how dates are written'}>
                  {(f) => (
                    <NativeSelect {...f} value={map.dateFormat} onChange={(e) => { set({ dateFormat: e.target.value as DateFormat | '' }); }}>
                      <option value="">Select a format</option>
                      {DATE_FORMATS.map((d) => <option key={d} value={d}>{d} ({DATE_FORMAT_EXAMPLE[d]})</option>)}
                    </NativeSelect>
                  )}
                </FormField>
                <ColumnSelect label="Description" required value={map.description} options={opts} onChange={(v) => { set({ description: v }); }} />
                <ColumnSelect label="Reference" value={map.reference} options={opts} onChange={(v) => { set({ reference: v }); }} optional />
              </div>
              <fieldset>
                <legend className="mb-2 text-[13px] font-medium text-foreground-secondary">Amounts</legend>
                <div className="flex flex-wrap gap-x-6 gap-y-2">
                  <label className="flex items-center gap-2 text-sm text-foreground">
                    <input type="radio" name={`${fileId}-layout`} checked={map.layout === 'split'} onChange={() => { set({ layout: 'split' }); }} className="size-4 accent-[var(--accent)]" />
                    Separate withdrawal and deposit columns
                  </label>
                  <label className="flex items-center gap-2 text-sm text-foreground">
                    <input type="radio" name={`${fileId}-layout`} checked={map.layout === 'signed'} onChange={() => { set({ layout: 'signed' }); }} className="size-4 accent-[var(--accent)]" />
                    One amount column (negative, “Dr” or brackets = withdrawal)
                  </label>
                </div>
              </fieldset>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {map.layout === 'split' ? (
                  <>
                    <ColumnSelect label="Withdrawal (debit)" value={map.withdrawal} options={opts} onChange={(v) => { set({ withdrawal: v }); }} optional />
                    <ColumnSelect label="Deposit (credit)" value={map.deposit} options={opts} onChange={(v) => { set({ deposit: v }); }} optional />
                  </>
                ) : (
                  <ColumnSelect label="Amount" required value={map.amount} options={opts} onChange={(v) => { set({ amount: v }); }} />
                )}
              </div>
            </fieldset>

            {preview && <PreviewSection preview={preview} />}
            {!preview && <InlineAlert tone="info">Choose the date, date format and description columns to see a preview.</InlineAlert>}
          </>
        )}
      </div>
    </DialogContent>
  );
}

function ColumnSelect({ label, value, options, onChange, required, optional }: { label: string; value: string; options: string[]; onChange: (v: string) => void; required?: boolean; optional?: boolean }) {
  return (
    <FormField label={label} required={required}>
      {(f) => (
        <NativeSelect {...f} value={value} onChange={(e) => { onChange(e.target.value); }}>
          <option value="">{optional ? 'Not in the file' : 'Select a column'}</option>
          {options.map((o, i) => <option key={`${o}-${String(i)}`} value={o}>{o || `(column ${String(i + 1)} has no name)`}</option>)}
        </NativeSelect>
      )}
    </FormField>
  );
}

function PreviewSection({ preview }: { preview: ReturnType<typeof previewStatement> }) {
  if (preview.missing.length) {
    return <InlineAlert tone="warning" title="Columns needed">Choose: {preview.missing.join(', ')}.</InlineAlert>;
  }
  const shown = preview.rows.slice(0, PREVIEW_ROWS);
  return (
    <section aria-labelledby="import-preview-title" className="space-y-3">
      <h3 id="import-preview-title" className="text-base font-semibold text-foreground">Preview</h3>
      <p className="text-sm text-foreground-secondary" aria-live="polite">
        {preview.ok} row{preview.ok === 1 ? '' : 's'} ready · {preview.skipped} without an amount (skipped, e.g. opening or closing balance rows) · {preview.errors.length} with problems
      </p>
      {preview.errors.length > 0 && (
        <InlineAlert tone="danger" title="Fix these rows, then choose the file again">
          Nothing is imported while any row has a problem.
          <ul className="mt-1 list-disc pl-5">
            {preview.errors.slice(0, 20).map((r) => <li key={r.row}>Row {r.row}: {r.error}</li>)}
          </ul>
          {preview.errors.length > 20 && <p className="mt-1">…and {preview.errors.length - 20} more.</p>}
        </InlineAlert>
      )}
      {preview.ok === 0 && preview.errors.length === 0 && <InlineAlert tone="warning">No row has an amount. Check the amount columns.</InlineAlert>}
      <div className="rounded-md border border-border">
        <Table caption={`First ${String(shown.length)} rows of the statement as they will be read`}>
          <THead>
            <TR>
              <TH>Row</TH>
              <TH>Date</TH>
              <TH>Description</TH>
              <TH>Reference</TH>
              <TH numeric>Withdrawal</TH>
              <TH numeric>Deposit</TH>
              <TH>Check</TH>
            </TR>
          </THead>
          <TBody>
            {shown.map((r) => (
              <TR key={r.row}>
                <TD className="text-muted-foreground">{r.row}</TD>
                <TD className="whitespace-nowrap">{r.date ? formatDate(r.date) : '—'}</TD>
                <TD className="max-w-72 truncate" title={r.description}>{r.description || '—'}</TD>
                <TD>{r.reference ?? '—'}</TD>
                <TD numeric>{r.direction === 'withdrawal' ? <Money value={r.amount} /> : '—'}</TD>
                <TD numeric>{r.direction === 'deposit' ? <Money value={r.amount} /> : '—'}</TD>
                <TD>
                  {r.status === 'ok' && <StatusBadge status="approved" label="Ready" />}
                  {r.status === 'skip' && <StatusBadge status="excluded" label="Skipped" />}
                  {r.status === 'error' && <span className="text-xs font-medium text-danger">{r.error}</span>}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>
      {preview.rows.length > shown.length && <p className="text-xs text-muted-foreground">Showing the first {shown.length} of {preview.rows.length} rows; every row is checked.</p>}
    </section>
  );
}
