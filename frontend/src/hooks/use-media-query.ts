import { useSyncExternalStore } from 'react';

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window.matchMedia !== 'function') return () => undefined;
      const m = window.matchMedia(query);
      m.addEventListener('change', onChange);
      return () => { m.removeEventListener('change', onChange); };
    },
    () => (typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : true),
    () => true,
  );
}

/** Desktop = persistent sidebar (HRMS layout). Below it the sidebar becomes a drawer. */
export const useIsDesktop = () => useMediaQuery('(min-width: 1024px)');
