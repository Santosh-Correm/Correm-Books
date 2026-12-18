import { useEffect } from 'react';
import { useBlocker } from 'react-router';
import { ConfirmDialog } from '@/components/ui/alert-dialog';

/**
 * Navigation state for the redirect right after a successful save. The save's success handler
 * runs before React re-renders, so `when` is still true then; this marks the navigation as safe.
 * Use: navigate(to, { state: AFTER_SAVE }).
 */
export const AFTER_SAVE = { afterSave: true } as const;

const isAfterSave = (state: unknown) => typeof state === 'object' && state !== null && (state as { afterSave?: unknown }).afterSave === true;

/** Warns before leaving a form with unsaved changes (in-app navigation and tab close). */
export function UnsavedChangesGuard({ when }: { when: boolean }) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => when && currentLocation.pathname !== nextLocation.pathname && !isAfterSave(nextLocation.state));
  useEffect(() => {
    if (!when) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => { window.removeEventListener('beforeunload', onBeforeUnload); };
  }, [when]);
  return (
    <ConfirmDialog
      open={blocker.state === 'blocked'}
      onOpenChange={(o) => { if (!o && blocker.state === 'blocked') blocker.reset(); }}
      title="Leave without saving?"
      description="Your changes on this page have not been saved and will be lost."
      confirmLabel="Leave page"
      onConfirm={() => { if (blocker.state === 'blocked') blocker.proceed(); }}
    />
  );
}
