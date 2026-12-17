/**
 * Tests truncate tables and drop databases. Refuse to run unless the target is
 * unmistakably a test database, so a mis-set DATABASE_URL can never wipe
 * development or production data.
 */
export function assertTestDatabase(controlUrl: string, tenantPrefix: string): void {
  const dbName = new URL(controlUrl).pathname.replace(/^\//, '');
  if (!/(^|_)test(_|$)/.test(dbName)) {
    throw new Error(`Refusing to run tests against database "${dbName}": its name must contain "test".`);
  }
  if (!tenantPrefix.includes('test')) {
    throw new Error(`Refusing to run tests with TENANT_DB_PREFIX "${tenantPrefix}": it must contain "test".`);
  }
}
