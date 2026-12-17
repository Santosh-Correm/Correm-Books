/* eslint-disable no-console -- command-line tool output */
/**
 * Writes docs/audit/COMPLETE_API_ROUTE_REGISTER.md from docs/api/openapi.json
 * (run `npm run openapi:generate` first). Nothing in the register is typed by
 * hand: routes, permissions and validation come from the route definitions;
 * the test column comes from scanning the test files for each route.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface Schema {
  type?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  $ref?: string;
  allOf?: Schema[];
}
interface Operation {
  summary?: string;
  tags?: string[];
  security?: Record<string, unknown>[];
  parameters?: { name: string; in: string; required?: boolean }[];
  requestBody?: { content?: Record<string, { schema?: Schema }> };
  responses?: Record<string, unknown>;
  'x-permission'?: string;
}
interface OpenApi {
  paths: Record<string, Record<string, Operation>>;
  components?: { schemas?: Record<string, Schema> };
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const doc = JSON.parse(readFileSync(path.join(root, 'docs', 'api', 'openapi.json'), 'utf8')) as OpenApi;

function resolve(s: Schema | undefined): Schema | undefined {
  if (!s) return undefined;
  if (s.$ref) return resolve(doc.components?.schemas?.[s.$ref.split('/').pop() ?? '']);
  if (s.allOf) return { properties: Object.assign({}, ...s.allOf.map((x) => resolve(x)?.properties ?? {})) as Record<string, Schema>, required: s.allOf.flatMap((x) => resolve(x)?.required ?? []) };
  return s;
}

function bodyFields(op: Operation): string {
  const schema = resolve(op.requestBody?.content?.['application/json']?.schema);
  if (!schema?.properties) return '—';
  const req = new Set(schema.required ?? []);
  return Object.keys(schema.properties)
    .map((k) => (req.has(k) ? `**${k}**` : k))
    .join(', ');
}

const params = (op: Operation, where: string) =>
  (op.parameters ?? [])
    .filter((p) => p.in === where)
    .map((p) => (p.required ? `**${p.name}**` : p.name))
    .join(', ') || '—';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const full = path.join(dir, f);
    return statSync(full).isDirectory() ? walk(full) : full.endsWith('.ts') ? [full] : [];
  });
}
const testLines = walk(path.join(root, 'tests')).flatMap((f) => readFileSync(f, 'utf8').split('\n').map((line) => ({ file: path.relative(root, f).replace(/\\/g, '/'), line })));

/** Test files with a line calling this method on this path (path parameters match any value). */
function testsFor(method: string, apiPath: string): string[] {
  const rel = apiPath.replace(/^\/api\/v1/, '');
  const pattern = rel
    .split('/')
    .map((seg) => (seg.startsWith('{') ? '[^/\'"`?]+' : seg.replace(/[.*+?^$()|[\]\\]/g, '\\$&')))
    .join('/');
  const helper = `signed${method.charAt(0).toUpperCase()}${method.slice(1)}`;
  const re = new RegExp(`(\\.${method}|${helper})\\(\\s*[\`'"](/api/v1)?${pattern}(\\?|[\`'"])`);
  return [...new Set(testLines.filter((t) => re.test(t.line)).map((t) => t.file))];
}

const rows: string[] = [];
let total = 0;
let tested = 0;
const byTag = new Map<string, string[]>();
for (const [p, ops] of Object.entries(doc.paths).sort(([a], [b]) => a.localeCompare(b))) {
  for (const [method, op] of Object.entries(ops)) {
    total += 1;
    const tag = op.tags?.[0] ?? '—';
    const auth = (op.security ?? []).map((s) => Object.keys(s).join('+')).join(', ') || 'public';
    const scope = p.startsWith('/api/v1') ? 'organisation (from session)' : p.startsWith('/api/public/suite') ? 'organisation (signed request)' : '—';
    const success = Object.keys(op.responses ?? {}).filter((s) => s.startsWith('2') || s.startsWith('3')).join(', ');
    const errors = Object.keys(op.responses ?? {}).filter((s) => s.startsWith('4') || s.startsWith('5')).join(', ');
    const tests = testsFor(method, p);
    if (tests.length > 0) tested += 1;
    const row = `| ${method.toUpperCase()} | \`${p}\` | ${op.summary ?? ''} | ${params(op, 'path')} | ${params(op, 'query')} | ${bodyFields(op)} | ${auth} | ${op['x-permission'] ?? (auth === 'public' ? '—' : 'session only')} | ${scope} | ${success} | ${errors} | ${tests.length > 0 ? tests.map((t) => t.replace(/^tests\//, '')).join('<br>') : '**none found**'} |`;
    byTag.set(tag, [...(byTag.get(tag) ?? []), row]);
  }
}
for (const [tag, list] of [...byTag].sort(([a], [b]) => a.localeCompare(b))) {
  rows.push(`\n### ${tag} (${String(list.length)})\n`);
  rows.push('| Method | Endpoint | Purpose | Path params | Query | Body (**required**) | Auth | Permission | Org scope | Success | Errors | Referenced by tests |');
  rows.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  rows.push(...list);
}

const out = `# Complete API Route Register

> **Generated** by \`npm run docs:routes\` from \`docs/api/openapi.json\`, which is itself generated from the
> route definitions (\`npm run openapi:generate\`). Do not edit by hand.

- Routes: **${String(total)}**; referenced by at least one automated test: **${String(tested)}**.
- *Permission* is the \`resource:action\` the route's middleware enforces (backend check, never only UI).
- *Org scope*: every \`/api/v1\` route runs against the caller's own organisation database, resolved from the
  session — never from a client-supplied organisation id.
- *Referenced by tests* is an automated scan for a call of that method on that path in \`tests/\`; it shows
  that a test exercises the route, not that every case of the route is covered. See the module matrix for
  verified behaviour.
- Every response uses the envelope \`{ success, data, meta? }\` / \`{ success:false, error:{ code, message, details, requestId } }\`.
- Controllers, services and models per module: see \`MODULE_IMPLEMENTATION_MATRIX.md\`.
${rows.join('\n')}
`;
writeFileSync(path.join(root, 'docs', 'audit', 'COMPLETE_API_ROUTE_REGISTER.md'), out);
console.log(`Wrote docs/audit/COMPLETE_API_ROUTE_REGISTER.md (${String(total)} routes, ${String(tested)} referenced by tests)`);
