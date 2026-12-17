import path from 'node:path';

/**
 * The organisation's own folder for files: `<dataDir>/orgs/<organisation id>`.
 * One definition for every writer (attachments) and for the lifecycle service,
 * which reports and deletes it with the organisation.
 */
export function organisationFilesDir(dataDir: string, organisationId: number): string {
  if (!Number.isSafeInteger(organisationId) || organisationId <= 0) throw new Error('invalid organisation id');
  const root = path.resolve(dataDir, 'orgs');
  const dir = path.resolve(root, String(organisationId));
  if (path.dirname(dir) !== root) throw new Error('organisation files path escaped the data directory');
  return dir;
}
