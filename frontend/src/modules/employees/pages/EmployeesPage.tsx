import { NotAvailablePage } from '@/components/feedback/not-available-page';

export default function EmployeesPage() {
  return (
    <NotAvailablePage
      title="Employees & Payroll"
      feature="Payroll"
      reason={
        <>
          Employee records, salary components, payroll runs and payslips are not built. Payroll will stay switched off until India's statutory rules
          (PF, ESI, professional tax, TDS on salary) are verified and implemented — CORREM BOOKS never shows payroll figures it cannot stand behind.
          Employee reimbursements are handled in Expenses.
        </>
      }
      alternatives={[{ label: 'Go to Expenses', to: '/expenses' }]}
    />
  );
}
