import type { ReactNode } from 'react';
import { Logo } from '@/components/layout/logo';
import { usePageTitle } from '@/hooks/use-page-title';

/** Centered card for pages shown without a session (errors, development sign-in). */
export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  usePageTitle(title);
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background p-6">
      <div className="mb-6">
        <Logo />
      </div>
      <div className="w-full max-w-lg rounded-lg border border-border bg-surface p-6 sm:p-8">
        <h1 className="text-xl font-semibold text-foreground">{title}</h1>
        <div className="mt-3 text-sm text-foreground-secondary">{children}</div>
      </div>
    </main>
  );
}
