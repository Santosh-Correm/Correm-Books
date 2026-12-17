import pg from 'pg';

const DB_NAME_RE = /^[a-z][a-z0-9_]{1,62}$/;

/** Validated, double-quoted identifier for CREATE/DROP DATABASE (names are generated, never user input). */
export function quoteDbName(name: string): string {
  if (!DB_NAME_RE.test(name)) throw new Error(`Refusing unsafe database name: ${name}`);
  return `"${name}"`;
}

/** The same server and credentials as `baseUrl`, but another database. */
export function databaseUrlFor(baseUrl: string, dbName: string): string {
  if (!DB_NAME_RE.test(dbName)) throw new Error(`Refusing unsafe database name: ${dbName}`);
  const url = new URL(baseUrl);
  url.pathname = `/${dbName}`;
  return url.toString();
}

export function databaseNameOf(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

/** Upper bound for CREATE/DROP DATABASE, which wait for a checkpoint that can take a minute on slow disks. */
export const DATABASE_DDL_TIMEOUT_MS = 10 * 60_000;

/**
 * Runs CREATE/DROP/ALTER DATABASE statements on a dedicated connection with
 * their own statement timeout. They cannot run inside a transaction and force a
 * checkpoint, which can exceed the ordinary request timeout on a slow disk.
 */
export async function runDatabaseDdl(adminUrl: string, statements: string[], timeoutMs = DATABASE_DDL_TIMEOUT_MS): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl, application_name: 'correm-books-ddl' });
  await client.connect();
  try {
    await client.query(`SET statement_timeout = ${String(Math.trunc(timeoutMs))}`);
    for (const statement of statements) await runWithDropRetry(client, statement);
  } finally {
    await client.end();
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * DROP DATABASE … WITH (FORCE) fails, rather than waits, when a session it may
 * not terminate is connected at that moment — typically an autovacuum worker
 * that finishes within seconds — or when a connection arrives during the drop.
 * Those two cases are retried a few times; anything else fails at once.
 */
async function runWithDropRetry(client: pg.Client, statement: string, attempts = 6): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await client.query(statement);
      return;
    } catch (err) {
      const e = err as { code?: string; message?: string };
      const transient = /^\s*DROP DATABASE/i.test(statement) && (e.code === '55006' || (e.code === '42501' && /terminate process/i.test(e.message ?? '')));
      if (!transient || attempt >= attempts) throw err;
      await sleep(500 * attempt);
    }
  }
}

/** Runs `fn` with a short-lived single connection (tooling, exports, checks). */
export async function withConnection<T>(url: string, fn: (client: pg.Client) => Promise<T>, applicationName = 'correm-books-tool'): Promise<T> {
  const client = new pg.Client({ connectionString: url, application_name: applicationName });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}
