import type { PlatformAccess, PlatformAccessProvider } from '../seat-access/platform-access.js';

/**
 * DEVELOPMENT AND TEST ONLY. Stand-in identities for the Correm Suite platform
 * so the app can be built and tested without the real SSO. These are used only
 * when AUTH_MODE=dev (refused in production and on non-loopback hosts, see
 * config/env.ts) or when a test injects them explicitly.
 *
 * Organisation ids 9001/9002 are dedicated test organisations. Company
 * organisations 15 and 2 must never appear here.
 */

export interface DevOrganisation {
  platformOrgId: string;
  name: string;
}

export interface DevUser {
  key: string;
  platformUserId: string;
  email: string;
  name: string;
  memberships: { platformOrgId: string; role: string; seat: boolean }[];
}

export const DEV_ORGANISATIONS: readonly DevOrganisation[] = [
  { platformOrgId: '9001', name: 'Alpha Traders (test organisation)' },
  { platformOrgId: '9002', name: 'Beta Services (test organisation)' },
];

export const DEV_USERS: readonly DevUser[] = [
  {
    key: 'admin',
    platformUserId: 'dev-user-admin',
    email: 'admin@alpha.example.test',
    name: 'Asha Admin',
    memberships: [
      { platformOrgId: '9001', role: 'admin', seat: true },
      { platformOrgId: '9002', role: 'admin', seat: true },
    ],
  },
  {
    key: 'accountant',
    platformUserId: 'dev-user-accountant',
    email: 'accounts@alpha.example.test',
    name: 'Arjun Accountant',
    memberships: [{ platformOrgId: '9001', role: 'accountant', seat: true }],
  },
  {
    key: 'staff',
    platformUserId: 'dev-user-staff',
    email: 'staff@alpha.example.test',
    name: 'Sana Staff',
    memberships: [{ platformOrgId: '9001', role: 'member', seat: true }],
  },
  {
    key: 'viewer',
    platformUserId: 'dev-user-viewer',
    email: 'viewer@alpha.example.test',
    name: 'Vikram Viewer',
    memberships: [{ platformOrgId: '9001', role: 'viewer', seat: true }],
  },
  {
    key: 'noseat',
    platformUserId: 'dev-user-noseat',
    email: 'noseat@alpha.example.test',
    name: 'Nikhil NoSeat',
    memberships: [{ platformOrgId: '9001', role: 'member', seat: false }],
  },
  {
    key: 'beta-admin',
    platformUserId: 'dev-user-beta-admin',
    email: 'admin@beta.example.test',
    name: 'Bela Beta',
    memberships: [{ platformOrgId: '9002', role: 'admin', seat: true }],
  },
];

/**
 * Answers platform access checks from the fixtures. Tests can change a seat or
 * simulate the platform being unreachable to exercise those paths.
 */
export class FixturePlatformAccessProvider implements PlatformAccessProvider {
  private readonly overrides = new Map<string, PlatformAccess>();
  private unavailable = false;

  constructor(private readonly users: readonly DevUser[] = DEV_USERS) {}

  async getAccess(platformUserId: string, platformOrgId: string): Promise<PlatformAccess> {
    await Promise.resolve();
    if (this.unavailable) throw new Error('platform unavailable (simulated)');
    const override = this.overrides.get(`${platformUserId}|${platformOrgId}`);
    if (override) return override;
    const m = this.users.find((u) => u.platformUserId === platformUserId)?.memberships.find((x) => x.platformOrgId === platformOrgId);
    return m ? { member: true, role: m.role, seat: m.seat } : { member: false, role: 'none', seat: false };
  }

  setAccess(platformUserId: string, platformOrgId: string, access: PlatformAccess): void {
    this.overrides.set(`${platformUserId}|${platformOrgId}`, access);
  }

  setUnavailable(value: boolean): void {
    this.unavailable = value;
  }

  reset(): void {
    this.overrides.clear();
    this.unavailable = false;
  }
}
