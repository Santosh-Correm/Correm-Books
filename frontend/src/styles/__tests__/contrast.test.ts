import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Read as plain text (Vitest does not load CSS); Vitest runs from the frontend folder.
const read = (f: string) => readFileSync(resolve(process.cwd(), 'src/styles', f), 'utf8');

/** WCAG 2.2 contrast of the theme tokens, read from the CSS files themselves. */
const tokens = (css: string) => Object.fromEntries([...css.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1] ?? '', (m[2] ?? '').toLowerCase()]));

const light = tokens(read('tokens.css'));
const dark = { ...light, ...tokens(read('themes.css')) };

function luminance(hex: string) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (c[0] ?? 0) + 0.7152 * (c[1] ?? 0) + 0.0722 * (c[2] ?? 0);
}
function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return ((x ?? 0) + 0.05) / ((y ?? 0) + 0.05);
}

// [text token, background token, minimum ratio]: 4.5 for text, 3 for UI component boundaries.
const PAIRS: [string, string, number][] = [
  ['foreground', 'background', 4.5],
  ['foreground', 'surface', 4.5],
  ['foreground-secondary', 'surface', 4.5],
  ['muted-on-grey', 'background', 4.5],
  ['muted-on-grey', 'surface-muted', 4.5],
  ['muted-foreground', 'surface', 4.5],
  ['muted-on-hover', 'surface-hover', 4.5],
  ['muted-on-tint', 'accent-soft', 4.5],
  ['accent', 'surface', 4.5],
  ['accent', 'background', 4.5],
  ['primary-foreground', 'primary', 4.5],
  ['table-head-foreground', 'table-head', 4.5],
  ['accent-foreground', 'accent', 4.5],
  ['success', 'success-soft', 4.5],
  ['warning', 'warning-soft', 4.5],
  ['danger', 'danger-soft', 4.5],
  ['danger', 'surface', 4.5],
  ['info', 'info-soft', 4.5],
  ['accent', 'accent-soft', 4.5],
  ['ring', 'surface', 3],
  // Chart bars are graphics (WCAG 1.4.11): 3:1 against what they sit on.
  ['chart-budget', 'surface', 3],
  ['chart-budget', 'background', 3],
  ['chart-actual', 'surface', 3],
  ['chart-actual', 'background', 3],
  // The sign-in panel is the same in both themes.
  ['auth-panel-foreground', 'auth-panel', 4.5],
  ['auth-panel-muted', 'auth-panel', 4.5],
];

describe.each([
  ['light', light],
  ['dark', dark],
])('%s theme contrast', (_name, t) => {
  it.each(PAIRS)('%s on %s ≥ %s:1', (fg, bg, min) => {
    const a = t[fg];
    const b = t[bg];
    expect(a, `token --${fg}`).toBeDefined();
    expect(b, `token --${bg}`).toBeDefined();
    expect(contrast(a ?? '', b ?? '')).toBeGreaterThanOrEqual(min);
  });
});

// Form field and checkbox borders: 3:1 in light mode (checklist 2.6). Dark mode draws form fields with the
// hairline colour by design (checklist 2.1, "border-control = border" in dark), so only light is checked.
describe('light theme control borders', () => {
  it.each([['input', 'surface'], ['input', 'background'], ['checkbox-border', 'surface'], ['checkbox-border', 'background']])('%s on %s ≥ 3:1', (fg, bg) => {
    expect(contrast(light[fg] ?? '', light[bg] ?? '')).toBeGreaterThanOrEqual(3);
  });
});
