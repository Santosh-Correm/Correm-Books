import type request from 'supertest';
import { expect } from 'vitest';
import { gstinCheckCharacter } from '../../src/modules/gst/domain/gst-identifiers.js';
import { TestClient, type TestRuntime } from './harness.js';

/** A structurally valid GSTIN (correct check character) for a state and PAN — test data only. */
export function testGstin(state: string, pan: string, entity = '1'): string {
  const body = `${state}${pan}${entity}Z`;
  return `${body}${gstinCheckCharacter(body)}`;
}

/** Business API client: /api/v1 prefix, and assertions on the response envelope. */
export class Books {
  constructor(readonly client: TestClient) {}

  static async signIn(rt: TestRuntime, user: string, org: string): Promise<Books> {
    const c = new TestClient(rt.app);
    await c.loginAs(user, org);
    return new Books(c);
  }

  get(path: string, headers: Record<string, string> = {}) {
    return this.client.get(`/api/v1${path}`, headers);
  }
  post(path: string, body?: unknown, headers: Record<string, string> = {}) {
    return this.client.post(`/api/v1${path}`, body, { headers });
  }
  put(path: string, body?: unknown) {
    return this.client.put(`/api/v1${path}`, body);
  }
  delete(path: string) {
    return this.client.delete(`/api/v1${path}`);
  }

  /** Data of a successful response; fails the test with the error envelope otherwise. */
  async ok<T = Record<string, unknown>>(res: Promise<request.Response> | request.Response, status = 200): Promise<T> {
    const r = await res;
    if (r.status !== status) throw new Error(`expected ${String(status)}, got ${String(r.status)}: ${JSON.stringify(r.body)}`);
    return (r.body as { data: T }).data;
  }

  /** Error envelope of a failed response with the expected status (and business rule, if given). */
  async fails(res: Promise<request.Response> | request.Response, status: number, ruleOrCode?: string): Promise<{ code: string; message: string; details: Record<string, unknown> | null }> {
    const r = await res;
    if (r.status !== status) throw new Error(`expected ${String(status)}, got ${String(r.status)}: ${JSON.stringify(r.body)}`);
    const error = (r.body as { error: { code: string; message: string; details: Record<string, unknown> | null } }).error;
    expect((r.body as { success: boolean }).success).toBe(false);
    if (ruleOrCode) expect([error.code, error.details?.['rule']]).toContain(ruleOrCode);
    return error;
  }

  async taxRateId(name: string): Promise<string> {
    const rates = await this.ok<{ id: string; name: string }[]>(this.get('/tax-rates'));
    const rate = rates.find((r) => r.name === name);
    if (!rate) throw new Error(`tax rate ${name} not found in ${rates.map((r) => r.name).join(', ')}`);
    return rate.id;
  }

  async accountId(systemKeyOrName: string): Promise<string> {
    const accounts = await this.ok<{ id: string; name: string; systemKey: string | null }[]>(this.get('/accounts'));
    const a = accounts.find((x) => x.systemKey === systemKeyOrName || x.name === systemKeyOrName);
    if (!a) throw new Error(`account ${systemKeyOrName} not found`);
    return a.id;
  }

  /** Registers the organisation for GST in a state (regular scheme). */
  async registerForGst(state = '27', pan = 'AAPFU0939F'): Promise<void> {
    const s = await this.ok<{ version: number }>(this.get('/settings/organisation'));
    await this.ok(this.put('/settings/organisation', { version: s.version, gstRegistered: true, gstin: testGstin(state, pan), pan, stateCode: state }));
  }
}
