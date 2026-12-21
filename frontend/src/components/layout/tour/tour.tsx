import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useSession } from '@/app/providers/session';
import { Button } from '@/components/ui/button';
import { BackIcon, CloseIcon, NextIcon, SuccessIcon } from '@/constants/icons';
import { useIsDesktop } from '@/hooks/use-media-query';
import { cn } from '@/utils/cn';
import { TOUR_STEPS } from './tour-steps';

const TourContext = createContext<{ start: () => void } | null>(null);

/** Starts the guided tour (Help & Tutorial). */
export function useTour() {
  const ctx = useContext(TourContext);
  if (!ctx) throw new Error('useTour must be used inside <TourProvider>');
  return ctx;
}

/** Holds the guided tour for the signed-in app shell; the account menu and the Help page start it. */
export function TourProvider({ children, onStart }: { children: ReactNode; onStart?: () => void }) {
  const [open, setOpen] = useState(false);
  const value = useMemo(() => ({ start: () => { onStart?.(); setOpen(true); } }), [onStart]);
  return (
    <TourContext.Provider value={value}>
      {children}
      {open && <GuidedTour onClose={() => { setOpen(false); }} />}
    </TourContext.Provider>
  );
}

const SIDEBAR = 'aside[aria-label="Sidebar"]';
const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

/** Where the dimmed layer goes: everything under the header and right of the sidebar (HRMS style). */
function useDimArea(deps: unknown[]) {
  const [area, setArea] = useState({ top: 0, left: 0 });
  useEffect(() => {
    const measure = () => {
      const header = document.querySelector('header');
      const aside = document.querySelector<HTMLElement>(SIDEBAR);
      const asideBox = aside?.getBoundingClientRect();
      setArea({
        top: Math.max(0, header?.getBoundingClientRect().bottom ?? 0),
        left: asideBox && asideBox.width > 0 ? asideBox.right : 0,
      });
    };
    measure();
    window.addEventListener('resize', measure);
    const aside = document.querySelector(SIDEBAR);
    const ro = aside && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (aside) ro?.observe(aside);
    return () => { window.removeEventListener('resize', measure); ro?.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-measure when the step or page changes
  }, deps);
  return area;
}

/**
 * The guided tour, modelled on the Correm HRMS guide: a card at the bottom right with the step,
 * a short explanation and tips; each step opens its page and highlights its module in the sidebar
 * while the page behind is dimmed. Keyboard: → next, ← back, Esc closes.
 */
function GuidedTour({ onClose }: { onClose: () => void }) {
  const { can } = useSession();
  const steps = useMemo(() => TOUR_STEPS.filter((s) => !s.permission || can(s.permission[0], s.permission[1])), [can]);
  const [index, setIndex] = useState(0);
  const step = steps[Math.min(index, steps.length - 1)] ?? TOUR_STEPS[0];
  const first = index === 0;
  const last = index >= steps.length - 1;
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const isDesktop = useIsDesktop();
  const card = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(document.activeElement);
  const dim = useDimArea([step?.id, pathname, isDesktop]);

  const close = useCallback(() => {
    onClose();
    const back = opener.current;
    if (back instanceof HTMLElement && back.isConnected) back.focus();
  }, [onClose]);
  const next = useCallback(() => { if (last) close(); else setIndex((i) => i + 1); }, [last, close]);
  const prev = useCallback(() => { setIndex((i) => Math.max(0, i - 1)); }, []);

  // Each step opens its page.
  useEffect(() => {
    if (step?.route && pathname !== step.route) void navigate(step.route);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the step changes, not on every navigation
  }, [step?.id]);

  // Highlight the step's module in the sidebar (desktop; on a phone the sidebar is a closed drawer).
  useEffect(() => {
    if (!isDesktop || !step?.highlight) return;
    const aside = document.querySelector(SIDEBAR);
    const target = step.highlight === 'account-menu'
      ? aside?.querySelector('[aria-haspopup="menu"]')
      : aside?.querySelector(`a[href="${step.highlight}"]`);
    if (!(target instanceof HTMLElement)) return;
    target.setAttribute('data-tour-target', '');
    target.scrollIntoView({ block: 'nearest' });
    return () => { target.removeAttribute('data-tour-target'); };
  }, [step, isDesktop, pathname]);

  // Keep focus on the tour's main button, also after the page changes (the shell focuses the new heading first).
  useEffect(() => {
    const t = window.setTimeout(() => { card.current?.querySelector<HTMLElement>('[data-tour-primary]')?.focus({ preventScroll: true }); }, 120);
    return () => { window.clearTimeout(t); };
  }, [index, pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || isTyping(e.target)) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); prev(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [close, next, prev]);

  if (!step) return null;
  const Icon = step.icon;
  const total = steps.length;
  const titleId = 'tour-title';

  return (
    <>
      <div aria-hidden="true" className="fixed right-0 bottom-0 z-(--z-overlay) bg-overlay print-hidden" style={{ top: dim.top, left: dim.left }} />
      <div
        ref={card}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        aria-describedby="tour-body"
        className="fixed right-4 bottom-4 z-(--z-popover) w-[min(28rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-surface-elevated shadow-popover print-hidden"
      >
        <div className="h-1 bg-surface-hover" aria-hidden="true">
          <div className="h-full bg-primary transition-[width] duration-(--duration-base)" style={{ width: `${String(((index + 1) / total) * 100)}%` }} />
        </div>
        <div className="p-5">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-medium text-muted-foreground" aria-live="polite">
              CORREM BOOKS guide · Step {index + 1} of {total}
            </p>
            <button type="button" onClick={close} aria-label="Close the tour" className="rounded-md p-1 text-muted-foreground hover:bg-surface-hover hover:text-foreground">
              <CloseIcon className="size-4" aria-hidden="true" />
            </button>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-hover text-foreground" aria-hidden="true">
              <Icon className="size-5" />
            </span>
            <h2 id={titleId} className="text-lg font-semibold text-foreground">{step.title}</h2>
          </div>
          <div id="tour-body">
            <p className="mt-3 text-sm text-foreground-secondary">{step.body}</p>
            <ul className="mt-3 space-y-2">
              {step.tips.map((tip) => (
                <li key={tip} className="flex gap-2 text-sm text-foreground-secondary">
                  <SuccessIcon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                  <span>{tip}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-4 flex justify-center gap-1.5" aria-hidden="true">
            {steps.map((s, i) => (
              <span key={s.id} className={cn('h-1.5 rounded-full transition-all', i === index ? 'w-5 bg-primary' : 'w-1.5 bg-border-strong')} />
            ))}
          </div>
          <div className="mt-4 flex items-center justify-between gap-2">
            <Button variant="ghost" onClick={close}>Skip</Button>
            <div className="flex gap-2">
              {!first && <Button variant="secondary" icon={<BackIcon aria-hidden="true" />} onClick={prev}>Back</Button>}
              <Button data-tour-primary="" onClick={next}>
                {first ? 'Start tour' : last ? 'Finish' : 'Next'}
                {!last && <NextIcon aria-hidden="true" />}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
