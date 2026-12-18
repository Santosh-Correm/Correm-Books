/**
 * Print rules for report pages. The app header and page actions already use
 * `print-hidden`; the shared sidebar does not, so it is hidden here while a
 * report page is mounted (a shared `print-hidden` on AppSidebar would make this
 * unnecessary).
 */
const CSS = `@media print {
  aside[aria-label="Sidebar"] { display: none !important; }
  main#main { width: 100% !important; }
  main#main > div { max-width: none !important; padding: 0 !important; }
}`;

export function PrintStyles() {
  return <style>{CSS}</style>;
}
