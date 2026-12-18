import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormField } from '@/components/forms/form-field';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { SearchIcon } from '@/constants/icons';
import { gstApi } from '../api';

/**
 * GSTIN checker (POST /gst/gstin-check). The backend checks the structure
 * offline — length, state code, embedded PAN and check character. It does not
 * contact the GST Network, so a "valid" answer never means "registered".
 */
export function GstinChecker({ className }: { className?: string }) {
  const [gstin, setGstin] = useState('');
  const [empty, setEmpty] = useState(false);
  const check = useMutation({
    mutationFn: (value: string) => gstApi.gstinCheck(value),
    onError: (e) => { notify.error(e, 'Could not check the GSTIN'); },
  });
  const r = check.data;
  return (
    <Card className={className}>
      <CardHeader title="GSTIN checker" description="Checks the format, state code, PAN and check character offline." />
      <CardBody className="space-y-4">
        <form
          noValidate
          className="flex flex-wrap items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const v = gstin.trim().toUpperCase();
            setEmpty(v === '');
            if (v) check.mutate(v);
          }}
        >
          <FormField label="GSTIN" required className="min-w-48 flex-1" error={empty ? 'Enter a GSTIN to check' : undefined} hint="15 characters, e.g. 27AAPFU0939F1ZV">
            {(f) => (
              <Input
                {...f}
                value={gstin}
                maxLength={20}
                autoComplete="off"
                spellCheck={false}
                className="font-mono uppercase"
                onChange={(e) => { setGstin(e.target.value); if (check.data) check.reset(); }}
              />
            )}
          </FormField>
          <Button type="submit" variant="secondary" icon={<SearchIcon />} loading={check.isPending} className="mt-[25px]">
            Check
          </Button>
        </form>
        <div aria-live="polite">
          {r && r.valid && (
            <InlineAlert tone="success" title="The format is valid">
              <span className="font-mono">{r.gstin}</span>
              {r.stateName && <> · {r.stateCode} {r.stateName}</>}
              {r.pan && <> · PAN <span className="font-mono">{r.pan}</span></>}
            </InlineAlert>
          )}
          {r && !r.valid && (
            <InlineAlert tone="danger" title="This is not a valid GSTIN">
              {r.message ?? 'The GSTIN does not have the right structure.'}
            </InlineAlert>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          <strong className="font-semibold text-foreground-secondary">Not verified with the GST Network.</strong> A valid format does not mean the taxpayer is
          registered or active: live lookup needs a GST Suvidha Provider integration, which is not configured.
        </p>
      </CardBody>
    </Card>
  );
}
