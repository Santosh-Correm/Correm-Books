import { useCallback, useEffect, useState } from 'react';
import { useSession } from '@/app/providers/session';
import { InlineAlert } from '@/components/feedback/states';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { CheckIcon, CloseIcon, PendingIcon } from '@/constants/icons';
import { todayIso } from '@/utils/dates';
import { announcedMinutes, elapsedMs, formatClock, minutesToLog, parseTimerStart, reachedLimit, timerStorageKey } from '../lib/timer';
import { LogTimeDialog } from './log-time-dialog';

function readStart(key: string): number | null {
  try {
    return parseTimerStart(localStorage.getItem(key), Date.now());
  } catch {
    return null;
  }
}

function writeStart(key: string, start: number | null) {
  try {
    if (start === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(start));
  } catch {
    /* storage unavailable: the timer lasts for this page only */
  }
}

/**
 * Zoho's timer: Start → a running clock; Stop → the Log time dialog with the
 * elapsed time (rounded up to the next whole minute) and today's date. Only the
 * start time is kept (localStorage, per user), so the timer survives reloads and
 * is shared by every tab. It stops counting at 24 hours, the most one entry holds.
 */
export function TimerControl({ projectId }: { projectId?: string | undefined }) {
  const { me } = useSession();
  const key = timerStorageKey(me.user.id);
  const [start, setStart] = useState<number | null>(() => readStart(key));
  const [now, setNow] = useState(() => Date.now());
  const [logging, setLogging] = useState<{ minutes: number; workDate: string } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const running = start !== null;
  const capped = running && reachedLimit(start, now);

  useEffect(() => {
    if (start === null || capped) return;
    const t = window.setInterval(() => { setNow(Date.now()); }, 1000);
    return () => { window.clearInterval(t); };
  }, [start, capped]);

  // Another tab started, stopped or discarded the timer.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== key && e.key !== null) return;
      setStart(readStart(key));
      setNow(Date.now());
    };
    window.addEventListener('storage', onStorage);
    return () => { window.removeEventListener('storage', onStorage); };
  }, [key]);

  const begin = useCallback(() => {
    const t = Date.now();
    writeStart(key, t);
    setStart(t);
    setNow(t);
  }, [key]);

  const clear = useCallback(() => {
    writeStart(key, null);
    setStart(null);
  }, [key]);

  const stop = () => {
    if (start === null) return;
    const t = Date.now();
    setNow(t);
    setLogging({ minutes: minutesToLog(elapsedMs(start, t)), workDate: todayIso() });
  };

  const elapsed = running ? elapsedMs(start, now) : 0;
  const minutes = announcedMinutes(elapsed);

  return (
    <div className="flex flex-wrap items-center gap-2">
      {running ? (
        <>
          <span className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-surface px-3 text-sm">
            <PendingIcon className="size-4 text-accent" aria-hidden="true" />
            <span className="sr-only">Timer</span>
            <span role="timer" aria-label="Elapsed time" className="font-mono font-medium text-foreground tabular-nums">
              {formatClock(elapsed)}
            </span>
          </span>
          <Button variant="secondary" icon={<CheckIcon />} onClick={stop}>
            Stop timer
          </Button>
          <Button variant="ghost" icon={<CloseIcon />} onClick={() => { setConfirmDiscard(true); }}>
            Discard
          </Button>
        </>
      ) : (
        <Button variant="secondary" icon={<PendingIcon />} onClick={begin}>
          Start timer
        </Button>
      )}
      {/* Announced at most once a minute: the text changes only when the whole minutes do. */}
      <span className="sr-only" aria-live="polite">
        {running ? (capped ? 'Timer stopped at 24 hours.' : `Timer running, ${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}.`) : ''}
      </span>
      {capped && (
        <InlineAlert tone="warning" title="The timer stopped at 24 hours" className="w-full">
          One time entry can hold at most 24 hours. Stop the timer to log 24:00, or discard it.
        </InlineAlert>
      )}
      <LogTimeDialog
        open={logging !== null}
        onOpenChange={(o) => { if (!o) setLogging(null); }}
        preset={logging ? { minutes: logging.minutes, workDate: logging.workDate, projectId } : undefined}
        description="Time from the timer, rounded up to the next whole minute. The timer keeps running until you save this entry or discard the timer."
        onSaved={() => { clear(); }}
      />
      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="Discard the timer?"
        description="The time on the timer is not logged. This cannot be undone."
        confirmLabel="Discard timer"
        onConfirm={() => { clear(); setConfirmDiscard(false); }}
      />
    </div>
  );
}
