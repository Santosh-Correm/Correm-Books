import type { ReactNode } from 'react';
import { useTheme } from '@/app/providers/theme';
import { LogoMark, Logo } from '@/components/layout/logo';
import { BankingIcon, DarkIcon, GstIcon, LightIcon, SalesIcon } from '@/constants/icons';
import { usePageTitle } from '@/hooks/use-page-title';

/** What CORREM BOOKS does — only features that exist (no filing or bank-feed claims). */
const HIGHLIGHTS = [
  { icon: SalesIcon, text: 'Invoices, bills and payments in one place' },
  { icon: GstIcon, text: 'GST on every document, with GST summary reports' },
  { icon: BankingIcon, text: 'Bank reconciliation, budgets and project billing' },
] as const;

/** Light / dark switch for pages without a session (kept on this device only, like the HRMS sign-in page). */
function ThemeSwitch() {
  const { resolved, setTheme } = useTheme();
  const next = resolved === 'dark' ? 'light' : 'dark';
  const Icon = resolved === 'dark' ? LightIcon : DarkIcon;
  return (
    <button
      type="button"
      onClick={() => { setTheme(next); }}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      className="flex size-10 items-center justify-center rounded-md text-foreground-secondary transition-colors hover:bg-surface-hover hover:text-foreground"
    >
      <Icon className="size-5" aria-hidden="true" />
    </button>
  );
}

/**
 * Pages shown without a session (development sign-in, sign-in errors, no access),
 * in the Correm HRMS sign-in style: a dark brand panel on the left and the page on
 * the right. CORREM BOOKS has no password sign-in of its own — production sign-in
 * always happens in Correm Suite.
 */
export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  usePageTitle(title);
  return (
    <div className="flex min-h-screen bg-background">
      <aside
        aria-label="About CORREM BOOKS"
        className="relative hidden w-[44%] max-w-[760px] shrink-0 flex-col justify-between overflow-hidden bg-auth-panel p-10 text-auth-panel-foreground lg:flex xl:p-14"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-40 -top-40 size-[640px] rounded-full opacity-60"
          style={{ background: 'radial-gradient(circle, rgb(43 53 101 / 0.45) 0%, transparent 65%)' }}
        />
        <div className="relative flex items-center gap-3">
          <LogoMark className="size-12 text-lg ring-1 ring-brand-amber/40" />
          <span className="text-xl font-semibold tracking-tight">Correm Books</span>
        </div>
        <div className="relative">
          <p className="text-4xl font-semibold leading-[1.15] tracking-tight xl:text-5xl">
            <span className="block">Your business books,</span>
            <span className="block">in one workspace.</span>
          </p>
          <ul className="mt-10 space-y-5">
            {HIGHLIGHTS.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-4">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-auth-panel-tile text-brand-amber">
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <span className="text-base text-auth-panel-muted xl:text-[17px]">{text}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-auth-panel-muted">© {new Date().getFullYear()} Correm Books · part of Correm Suite</p>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between p-5 sm:p-6">
          <span className="lg:hidden">
            <Logo />
          </span>
          <span className="ml-auto">
            <ThemeSwitch />
          </span>
        </div>
        <div className="flex flex-1 items-center justify-center px-6 pb-16">
          <div className="w-full max-w-[440px]">
            <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">{title}</h1>
            {subtitle && <p className="mt-2 text-base text-muted-foreground">{subtitle}</p>}
            <div className="mt-8 text-sm text-foreground-secondary">{children}</div>
          </div>
        </div>
      </main>
    </div>
  );
}
