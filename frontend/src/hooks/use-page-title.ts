import { useEffect } from 'react';

/** Sets the browser tab title in the suite format "<Page> - <App name>": "Invoices - CORREM BOOKS". */
export function usePageTitle(title: string | undefined) {
  useEffect(() => {
    document.title = title ? `${title} - CORREM BOOKS` : 'CORREM BOOKS';
  }, [title]);
}
