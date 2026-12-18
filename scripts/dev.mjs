#!/usr/bin/env node
/**
 * CORREM BOOKS — one command for local development (development machines only).
 *
 * Starts PostgreSQL and Redis when they are not running (project-local .local/ setup), then the API,
 * the background worker and the web app, waiting for each to be ready. One log, labelled
 * [api] [worker] [web], with credentials masked. Ctrl+C stops the app; the database and Redis keep
 * running. It never applies database migrations and refuses NODE_ENV=production.
 */
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const HELP = `
CORREM BOOKS local development

  npm run dev                        start everything; open the address it prints
  npm run dev -- --web-port 5190     another port for the web app (default 5180)
  npm run dev -- --api-port 4200     another port for the API (default: PORT in backend/.env)
  npm run dev -- --no-worker         without the background worker
  npm run dev:stop                   stop an app left running by an earlier npm run dev
  npm run dev:stop -- --services     also stop the project's PostgreSQL and Redis
`;

const WIN = process.platform === 'win32';
// One spelling of the drive letter for every child: tools such as Vitest load modules twice when C: and c: mix.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/^[a-z]:/, (d) => d.toUpperCase());
const BACKEND = path.join(ROOT, 'backend');
const FRONTEND = path.join(ROOT, 'frontend');
const LOCAL = path.join(ROOT, '.local');
const PID_FILE = path.join(LOCAL, 'dev-runner.json');

const COLOR = !!process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (COLOR ? `\x1b[${code}m${s}\x1b[0m` : s);
const LABELS = { dev: paint('33', '[dev]   '), api: paint('36', '[api]   '), worker: paint('35', '[worker]'), web: paint('32', '[web]   ') };
const say = (msg) => process.stdout.write(`${LABELS.dev} ${msg}\n`);
function fail(msg) {
  process.stderr.write(`${LABELS.dev} ${msg}\n`);
  process.exit(1);
}

// ---- options ---------------------------------------------------------------------------------
const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const VALUE_OPTIONS = ['--web-port', '--api-port'];
for (let i = 0; i < argv.length; i++) {
  if (VALUE_OPTIONS.includes(argv[i])) i++;
  else if (!['--help', '-h', '--stop', '--services', '--no-worker'].includes(argv[i])) fail(`Unknown option ${argv[i]}. Run with --help.`);
}
function portOption(name, fallback) {
  const i = argv.indexOf(name);
  const raw = i < 0 ? fallback : argv[i + 1];
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) fail(`${name} needs a port number (got ${String(raw)}).`);
  return n;
}

/** Never print credentials: database and Redis URLs are hidden, any other URL loses its user:password. */
function mask(line) {
  return line.replace(/\b(postgres(?:ql)?|rediss?):\/\/\S+/gi, '$1://***').replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1***@');
}

// ---- configuration from backend/.env (values never printed) -------------------------------------
function backendEnv() {
  const file = path.join(BACKEND, '.env');
  if (!existsSync(file)) fail('backend/.env is missing. Copy backend/.env.example to backend/.env and fill in local values (see backend/README.md).');
  // Variables already set in the shell win, as they do for the backend itself.
  return { ...parseEnv(readFileSync(file, 'utf8')), ...process.env };
}
function endpoint(raw, defaultPort, name) {
  if (!raw) fail(`${name} is not set in backend/.env.`);
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail(`${name} in backend/.env is not a valid URL.`);
  }
  const host = url.hostname.replace(/^\[|\]$/g, '') || 'localhost';
  return { host, port: Number(url.port || defaultPort), local: ['localhost', '127.0.0.1', '::1'].includes(host) };
}

// ---- small helpers ---------------------------------------------------------------------------
function canConnect(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}
const portBusy = async (port) => (await canConnect('127.0.0.1', port)) || (await canConnect('::1', port));

async function http(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4000), redirect: 'manual' });
    const text = await res.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: res.status, body };
  } catch {
    return { status: 0, body: null };
  }
}

class Stopping extends Error {}
let stopping = false;
async function waitUntil(timeoutMs, check, child) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (stopping) throw new Stopping();
    if (child && (child.exitCode !== null || child.signalCode !== null)) return false;
    if (await check()) return true;
    await sleep(500);
  }
  return false;
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}
/** Command lines of the given processes, to make sure a recorded process id is still ours. */
function commandLines(pids) {
  const map = new Map();
  const live = pids.filter((p) => Number.isInteger(p) && p > 0 && isAlive(p));
  if (live.length === 0) return map;
  const out = WIN
    ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter '${live.map((p) => `ProcessId=${p}`).join(' OR ')}' | ForEach-Object { [string]$_.ProcessId + [char]9 + $_.CommandLine }`], { encoding: 'utf8', windowsHide: true }).stdout
    : spawnSync('ps', ['-o', 'pid=,command=', '-p', live.join(',')], { encoding: 'utf8' }).stdout;
  for (const line of (out ?? '').split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (m) map.set(Number(m[1]), m[2].replaceAll('\\', '/').toLowerCase());
  }
  return map;
}
/** Processes recorded in the pid file that are still running and are really this project's. */
function recordedProcesses(record) {
  const root = ROOT.replaceAll('\\', '/').toLowerCase();
  const entries = [['runner', record.runner], ...Object.entries(record.apps ?? {})];
  const cmds = commandLines(entries.map(([, pid]) => pid));
  return entries.filter(([name, pid]) => {
    const cmd = cmds.get(pid);
    return !!cmd && (name === 'runner' ? cmd.includes('dev.mjs') : cmd.includes(root));
  });
}
function readPidFile() {
  try {
    return JSON.parse(readFileSync(PID_FILE, 'utf8'));
  } catch {
    return null;
  }
}
function killTree(pid, force) {
  if (!pid) return;
  if (WIN) {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, force ? 'SIGKILL' : 'SIGTERM');
      return;
    } catch {
      /* not a process group leader: try the process itself */
    }
  }
}

// ---- PostgreSQL and Redis --------------------------------------------------------------------
function findPgCtl() {
  const exe = WIN ? 'pg_ctl.exe' : 'pg_ctl';
  if (process.env.PG_BIN && existsSync(path.join(process.env.PG_BIN, exe))) return path.join(process.env.PG_BIN, exe);
  const base = 'C:/Program Files/PostgreSQL';
  if (WIN && existsSync(base)) {
    for (const v of readdirSync(base).filter((d) => /^\d+$/.test(d)).sort((a, b) => Number(b) - Number(a))) {
      if (existsSync(path.join(base, v, 'bin', exe))) return path.join(base, v, 'bin', exe);
    }
  }
  return spawnSync(exe, ['--version'], { stdio: 'ignore' }).status === 0 ? exe : null;
}
function findRedisServer() {
  if (process.env.REDIS_SERVER && existsSync(process.env.REDIS_SERVER)) return process.env.REDIS_SERVER;
  if (WIN && existsSync('C:/Program Files/Memurai/memurai.exe')) return 'C:/Program Files/Memurai/memurai.exe';
  return spawnSync('redis-server', ['--version'], { stdio: 'ignore' }).status === 0 ? 'redis-server' : null;
}

async function ensurePostgres(db) {
  if (await canConnect(db.host, db.port)) return 'already running';
  const dataDir = path.join(LOCAL, 'pgdata');
  const pgCtl = findPgCtl();
  if (!db.local || !existsSync(dataDir) || !pgCtl) {
    fail(`PostgreSQL is not reachable at ${db.host}:${db.port} (DATABASE_URL), and there is no project-local cluster (.local/pgdata) and pg_ctl to start. Start your PostgreSQL server, or set PG_BIN to its bin folder, then run this again.`);
  }
  say(`Starting PostgreSQL (.local/pgdata, port ${db.port})...`);
  // Detached, without pipes: postgres outlives pg_ctl, and Ctrl+C here must not reach it. Its log is .local/postgres.log.
  const code = await new Promise((resolve) => {
    const c = spawn(pgCtl, ['-D', dataDir, '-l', path.join(LOCAL, 'postgres.log'), '-w', '-t', '60', 'start'], { cwd: ROOT, stdio: 'ignore', detached: true, windowsHide: true });
    c.once('error', () => resolve(-1));
    c.once('exit', (exitCode) => resolve(exitCode ?? -1));
  });
  if (code !== 0 || !(await waitUntil(15_000, () => canConnect(db.host, db.port)))) fail('PostgreSQL did not start. See .local/postgres.log.');
  return 'started';
}

async function ensureRedis(redis) {
  if (await canConnect(redis.host, redis.port)) return 'already running';
  const conf = path.join(LOCAL, 'redis', 'redis.conf');
  const server = findRedisServer();
  if (!redis.local || !existsSync(conf) || !server) {
    fail(`Redis is not reachable at ${redis.host}:${redis.port} (REDIS_URL), and there is no project-local configuration (.local/redis/redis.conf) and Redis or Memurai to start. Start your Redis server (or set REDIS_SERVER), then run this again.`);
  }
  say(`Starting Redis (${path.basename(server)}, port ${redis.port})...`);
  const log = openSync(path.join(LOCAL, 'redis', 'redis.log'), 'a');
  const c = spawn(server, [conf], { cwd: ROOT, stdio: ['ignore', log, log], detached: true, windowsHide: true });
  c.once('error', () => {});
  c.unref();
  closeSync(log);
  if (!(await waitUntil(20_000, () => canConnect(redis.host, redis.port)))) fail('Redis did not start. See .local/redis/redis.log.');
  return 'started';
}

// ---- the app processes -----------------------------------------------------------------------
const children = new Map();
let ports = { api: 0, web: 0 };

function savePids() {
  if (stopping) return;
  mkdirSync(LOCAL, { recursive: true });
  const apps = Object.fromEntries([...children].map(([name, c]) => [name, c.pid]));
  writeFileSync(PID_FILE, `${JSON.stringify({ runner: process.pid, startedAt: new Date().toISOString(), apiPort: ports.api, webPort: ports.web, apps }, null, 2)}\n`);
}

function startApp(name, cwd, args, env, onLine) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...(COLOR ? { FORCE_COLOR: '1' } : {}), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: !WIN, // own process group on macOS/Linux, so it can be stopped as a whole
  });
  for (const stream of [child.stdout, child.stderr]) {
    readline.createInterface({ input: stream, crlfDelay: Infinity }).on('line', (line) => {
      const text = mask(line);
      onLine?.(text);
      process.stdout.write(`${LABELS[name]} ${text}\n`);
    });
  }
  child.once('error', (err) => {
    say(`The ${name} process could not start: ${err.message}`);
    void shutdown(1, false);
  });
  child.once('exit', (code, signal) => {
    children.delete(name);
    if (stopping) return;
    savePids();
    // Ctrl+C reaches every process in this console at once: let our own handler run first.
    setTimeout(() => {
      if (stopping) return;
      say(`The ${name} process stopped (${signal ?? `exit code ${String(code)}`}). Stopping the rest.`);
      void shutdown(1, false);
    }, 500);
  });
  children.set(name, child);
  savePids();
  return child;
}

async function shutdown(code, graceful = true) {
  if (stopping) return;
  stopping = true;
  const alive = () => [...children.values()].filter((c) => c.exitCode === null && c.signalCode === null);
  if (alive().length) say('Stopping the app...');
  if (!WIN) for (const c of alive()) killTree(c.pid, false);
  // On Windows, Ctrl+C already reached the children: give them time to close cleanly before forcing.
  if (graceful || !WIN) {
    const end = Date.now() + 6000;
    while (alive().length && Date.now() < end) await sleep(200);
  }
  for (const c of alive()) killTree(c.pid, true);
  rmSync(PID_FILE, { force: true });
  say('Stopped. PostgreSQL and Redis keep running (npm run dev:stop -- --services stops them).');
  process.exit(code);
}

// ---- commands --------------------------------------------------------------------------------
async function stopCommand(env, db, redis) {
  const record = readPidFile();
  if (record) {
    const running = recordedProcesses(record);
    for (const [, pid] of running) killTree(pid, true);
    rmSync(PID_FILE, { force: true });
    say(running.length ? `Stopped the app started by npm run dev (${running.map(([n]) => n).join(', ')}).` : 'The app recorded by npm run dev was no longer running.');
  } else {
    say('No app started by npm run dev is recorded as running.');
  }
  if (!has('--services')) return;

  if (!(await canConnect(db.host, db.port))) say('PostgreSQL is not running.');
  else {
    const pgCtl = findPgCtl();
    const dataDir = path.join(LOCAL, 'pgdata');
    const r = db.local && pgCtl && existsSync(dataDir) ? spawnSync(pgCtl, ['-D', dataDir, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', windowsHide: true }) : null;
    say(r?.status === 0 ? 'PostgreSQL stopped.' : 'PostgreSQL left running (not the project-local cluster in .local/pgdata, or it did not stop).');
  }

  if (!(await canConnect(redis.host, redis.port))) say('Redis is not running.');
  else if (!redis.local) say('Redis left running (not on this machine).');
  else {
    const url = new URL(env.REDIS_URL);
    const user = decodeURIComponent(url.username);
    const pass = decodeURIComponent(url.password);
    const resp = (...parts) => `*${parts.length}\r\n${parts.map((p) => `$${Buffer.byteLength(p)}\r\n${p}\r\n`).join('')}`;
    const payload = (pass ? resp('AUTH', ...(user ? [user, pass] : [pass])) : '') + resp('SHUTDOWN');
    await new Promise((resolve) => {
      const socket = net.connect({ host: redis.host, port: redis.port }, () => socket.write(payload));
      socket.setTimeout(5000, () => socket.destroy());
      socket.on('data', () => {});
      socket.once('close', resolve);
      socket.once('error', resolve);
    });
    const down = await waitUntil(10_000, async () => !(await canConnect(redis.host, redis.port)));
    say(down ? 'Redis stopped.' : 'Redis did not stop (check the password in REDIS_URL).');
  }
}

async function runCommand(env, db, redis) {
  if (env.NODE_ENV === 'production') fail('backend/.env has NODE_ENV=production. This runner is for local development only.');
  for (const dir of ['backend', 'frontend']) {
    if (!existsSync(path.join(ROOT, dir, 'node_modules'))) fail(`${dir}/node_modules is missing. Run npm install in ${dir}/ first.`);
  }
  if (!existsSync(path.join(BACKEND, 'src', 'generated'))) fail('The Prisma clients are missing. Run npm run db:generate in backend/ first.');
  const tsx = path.join(BACKEND, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const vite = path.join(FRONTEND, 'node_modules', 'vite', 'bin', 'vite.js');
  for (const bin of [tsx, vite]) if (!existsSync(bin)) fail(`${path.relative(ROOT, bin)} is missing. Run npm install in that folder.`);

  ports = { api: portOption('--api-port', env.PORT ?? '4100'), web: portOption('--web-port', process.env.WEB_PORT ?? '5180') };
  const record = readPidFile();
  if (record) {
    if (recordedProcesses(record).length) fail(`An earlier npm run dev is still running (http://localhost:${String(record.webPort)}). Use it, or stop it with npm run dev:stop and run this again.`);
    rmSync(PID_FILE, { force: true });
  }
  for (const [port, flag] of [[ports.api, '--api-port'], [ports.web, '--web-port']]) {
    if (await portBusy(port)) fail(`Port ${port} is already in use by another program. Free it, or choose another port with ${flag}.`);
  }

  const dbState = await ensurePostgres(db);
  const redisState = await ensureRedis(redis);
  say(`PostgreSQL ${db.host}:${db.port} ${dbState}; Redis ${redis.host}:${redis.port} ${redisState}.`);

  const apiHost = ['', '0.0.0.0', '::'].includes(env.HOST ?? '') ? '127.0.0.1' : env.HOST;
  const apiOrigin = `http://${apiHost.includes(':') ? `[${apiHost}]` : apiHost}:${ports.api}`;
  const webUrl = `http://localhost:${ports.web}`;
  // The backend builds sign-in and suite redirects from APP_BASE_URL: it must be the web app's address.
  const backendOverrides = { APP_BASE_URL: webUrl, PORT: String(ports.api) };

  say('Starting the API and the background worker (both restart when backend code changes)...');
  const api = startApp('api', BACKEND, [tsx, 'watch', '--clear-screen=false', 'src/server.ts'], backendOverrides);
  let workerReady = false;
  const worker = has('--no-worker')
    ? null
    : startApp('worker', BACKEND, [tsx, 'watch', '--clear-screen=false', 'src/worker.ts'], backendOverrides, (line) => {
        if (/worker started/i.test(line)) workerReady = true;
      });
  if (!(await waitUntil(180_000, async () => (await http(`${apiOrigin}/health/live`)).status === 200, api))) {
    throw new Error('The API did not start (see the [api] lines above).');
  }
  const health = await http(`${apiOrigin}/health`);
  const checks = health.body?.checks ?? {};
  const healthText = health.status === 200 ? 'ok' : `not ready (${Object.entries(checks).filter(([, v]) => v !== 'ok').map(([k]) => k).join(', ') || `HTTP ${health.status}`})`;
  if (checks.migrations && checks.migrations !== 'ok') {
    say('Database migrations are pending or failed. Review them with `npm run migrate -- status` in backend/, then apply with `npm run migrate -- up`. This runner never applies migrations.');
  }

  say('Starting the web app (pages update as you edit)...');
  const web = startApp('web', FRONTEND, [vite, '--port', String(ports.web), '--strictPort'], { BACKEND_URL: apiOrigin });
  if (!(await waitUntil(120_000, async () => (await http(webUrl)).status === 200, web))) {
    throw new Error('The web app did not start (see the [web] lines above).');
  }
  // Without a session the API answers 401: proof that the web app's /api proxy reaches it.
  const proxy = await http(`${webUrl}/api/v1/me`);
  const workerText = !worker ? 'off (--no-worker)' : (await waitUntil(60_000, () => workerReady, worker)) ? 'running' : 'started, not confirmed yet (see the [worker] lines)';

  const row = (k, v) => `  ${k.padEnd(14)}${v}`;
  process.stdout.write(
    [
      '',
      paint('1;32', '  CORREM BOOKS is running (local development)'),
      row('Open the app', `${paint('1;4', webUrl)}${env.AUTH_MODE === 'dev' ? '  (sign in as a development user)' : ''}`),
      row('API', `${apiOrigin}  health: ${healthText}`),
      row('Web -> API', proxy.status === 401 ? 'connected' : `not reachable (HTTP ${proxy.status || 'no answer'})`),
      row('Worker', workerText),
      row('PostgreSQL', `${db.host}:${db.port} (${dbState})`),
      row('Redis', `${redis.host}:${redis.port} (${redisState})`),
      '',
      '  Ctrl+C stops the app; PostgreSQL and Redis keep running.',
      '',
      '',
    ].join('\n'),
  );
}

async function main() {
  if (has('--help') || has('-h')) {
    process.stdout.write(HELP);
    return;
  }
  const env = backendEnv();
  const db = endpoint(env.DATABASE_URL, 5432, 'DATABASE_URL');
  const redis = endpoint(env.REDIS_URL, 6379, 'REDIS_URL');
  if (has('--stop')) return stopCommand(env, db, redis);

  process.on('SIGINT', () => void shutdown(0));
  process.on('SIGTERM', () => void shutdown(0));
  if (WIN) process.on('SIGBREAK', () => void shutdown(0));
  try {
    await runCommand(env, db, redis);
  } catch (err) {
    if (err instanceof Stopping) return;
    say(err instanceof Error ? err.message : String(err));
    await shutdown(1, false);
  }
}

await main();
