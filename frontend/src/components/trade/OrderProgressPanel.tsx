import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { formatQuantity } from '@/utils/money';
import type { DocFull } from './types';

/** How much of each order line is on invoices / bills, from the backend's order quantities. */
export function OrderProgressPanel({ doc, docLabel }: { doc: DocFull; docLabel: 'invoice' | 'bill' }) {
  const plural = `${docLabel}s`;
  return (
    <Card>
      <CardHeader title="Fulfilment" description={`Quantities on ${plural} made from this order. “Remaining” is what a new ${docLabel} can still take.`} />
      <CardBody className="px-0 pb-0">
        <Table caption="Order fulfilment by line">
          <THead>
            <TR>
              <TH>#</TH>
              <TH>Item</TH>
              <TH numeric>Ordered</TH>
              <TH numeric>On {plural} (drafts included)</TH>
              <TH numeric>On approved {plural}</TH>
              <TH numeric>Remaining</TH>
            </TR>
          </THead>
          <TBody>
            {doc.lines.map((l) => (
              <TR key={l.lineNumber}>
                <TD className="text-muted-foreground">{l.lineNumber}</TD>
                <TD>{l.description ?? '—'}</TD>
                <TD numeric>{formatQuantity(l.quantity)} {l.unit ?? ''}</TD>
                <TD numeric>{l.quantityOnDocuments !== undefined ? formatQuantity(l.quantityOnDocuments) : '—'}</TD>
                <TD numeric>{l.quantityBilled !== undefined ? formatQuantity(l.quantityBilled) : '—'}</TD>
                <TD numeric className="font-medium">{l.quantityRemaining !== undefined ? formatQuantity(l.quantityRemaining) : '—'}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </CardBody>
    </Card>
  );
}
