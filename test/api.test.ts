import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultRulesFile } from '../src/engine/config.js';
import { MockReviewer } from '../src/review/mock.js';
import { openDb } from '../src/server/db.js';
import { createServer } from '../src/server/http.js';
import { RiskService } from '../src/server/service.js';

let server: Server;
let base: string;

beforeAll(async () => {
  const service = new RiskService(openDb(':memory:'), { rulesFile: defaultRulesFile(), reviewer: new MockReviewer(), llmApply: true, llmTimeoutMs: 1000 });
  server = createServer(service, { onError: () => undefined });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}

const now = Date.now();
const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
const clean = (id: string) => ({
  id,
  timestamp: iso(0),
  amount: 3200,
  currency: 'USD',
  ip: '198.51.100.20',
  ip_geo: { country: 'US', lat: 40.7, lon: -74, city: 'New York' },
  customer: { id: 'cus_api', email: 'mo.khan@example.com', created_at: iso(300 * 86400_000) },
  card: { bin: '424242', last4: '4242', country: 'US' },
});
const risky = (id: string, extra: object = {}) => ({
  ...clean(id),
  amount: 120000,
  customer: { id: `cus_${id}`, email: `${id}@mailinator.com`, created_at: iso(3600_000) },
  card: { bin: '431940', last4: '0007', country: 'GB' },
  ...extra,
});

describe('API', () => {
  it('GET /health', async () => {
    expect((await call('GET', '/health')).body).toEqual({ status: 'ok', reviewer: 'mock', thresholds: { review: 40, block: 75 } });
  });

  it('POST /score approves a clean payment with latency, and replays a duplicate id', async () => {
    const first = await call('POST', '/score', clean('api_clean_1'));
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ id: 'api_clean_1', decision: 'approve', score: 0, reasons: [], decided_by: 'rules', duplicate: false });
    expect(first.body.latency_ms).toBeGreaterThanOrEqual(0);
    const again = await call('POST', '/score', clean('api_clean_1'));
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ id: 'api_clean_1', decision: 'approve', duplicate: true });
  });

  it('POST /score explains a risky payment and lets the reviewer decide with a reason', async () => {
    const { status, body } = await call('POST', '/score', risky('api_risky_1'));
    expect(status).toBe(201);
    expect(body.rule_decision).toBe('review');
    expect(body.decision).toBe('block');
    expect(body.decided_by).toBe('llm');
    expect(body.reasons.map((r: { rule_id: string }) => r.rule_id).sort()).toEqual(['bin_ip_country_mismatch', 'disposable_email', 'new_account_high_amount']);
    expect(body.second_opinion.reason).toContain('api_risky_1@mailinator.com');
    expect(body.second_opinion.masked_reason).not.toContain('mailinator');
  });

  it('POST /score rejects bad input with every problem listed', async () => {
    const bad = await call('POST', '/score', { amount: -5, currency: 'dollars' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.errors).toEqual(expect.arrayContaining(['amount must be a positive integer in minor units', 'customer is required']));
    expect((await call('POST', '/score', '{not json')).status).toBe(400);
  });

  it('GET /events lists newest first and GET /events/:id finds one', async () => {
    const list = await call('GET', '/events?limit=10');
    expect(list.body.data.length).toBeGreaterThanOrEqual(2);
    expect(list.body.data[0].received_at).toBeGreaterThanOrEqual(list.body.data[1].received_at);
    expect((await call('GET', '/events/api_clean_1')).body.decision).toBe('approve');
    expect((await call('GET', '/events/nope')).status).toBe(404);
    expect((await call('GET', '/events?limit=0')).status).toBe(400);
  });

  it('review queue: open case, analyst resolves it once', async () => {
    // Mixed signals the mock reviewer leaves for a human: foreign card on an older account.
    const r = await call('POST', '/score', risky('api_queue_1', { customer: { id: 'cus_q', email: 'q@example.com', created_at: iso(3600_000) } }));
    expect(r.body.decision).toBe('review');
    const open = await call('GET', '/cases?status=open');
    const c = open.body.data.find((x: { id: number }) => x.id === r.body.case_id);
    expect(c.decision.id).toBe('api_queue_1');
    const done = await call('POST', `/cases/${c.id}/resolve`, { decision: 'approve', note: 'Customer confirmed by phone' });
    expect(done.body).toMatchObject({ status: 'approved', resolved_by: 'analyst', note: 'Customer confirmed by phone' });
    expect((await call('GET', '/events/api_queue_1')).body).toMatchObject({ decision: 'approve', decided_by: 'analyst' });
    expect((await call('POST', `/cases/${c.id}/resolve`, { decision: 'block' })).status).toBe(409);
    expect((await call('POST', '/cases/999999/resolve', { decision: 'block' })).status).toBe(404);
    expect((await call('POST', `/cases/${c.id}/resolve`, { decision: 'maybe' })).status).toBe(400);
  });

  it('rules can be listed and switched off, which changes scoring', async () => {
    const rules = await call('GET', '/rules');
    expect(rules.body.data).toHaveLength(10);
    expect(rules.body.data.find((r: { id: string }) => r.id === 'disposable_email').hits_24h).toBeGreaterThan(0);
    const off = await call('PATCH', '/rules/disposable_email', { enabled: false });
    expect(off.body.enabled).toBe(false);
    const scored = await call('POST', '/score', risky('api_rules_1'));
    expect(scored.body.reasons.map((r: { rule_id: string }) => r.rule_id)).not.toContain('disposable_email');
    await call('PATCH', '/rules/disposable_email', { enabled: true });
    expect((await call('PATCH', '/rules/nope', { enabled: true })).status).toBe(404);
    expect((await call('PATCH', '/rules/disposable_email', { enabled: 'yes' })).status).toBe(400);
  });

  it('PUT /settings validates and applies thresholds', async () => {
    expect((await call('PUT', '/settings', { thresholds: { review: 80, block: 50 } })).status).toBe(400);
    expect((await call('PUT', '/settings', { thresholds: { review: 30, block: 70 } })).body.thresholds).toEqual({ review: 30, block: 70 });
    expect((await call('GET', '/health')).body.thresholds).toEqual({ review: 30, block: 70 });
    await call('PUT', '/settings', { thresholds: { review: 40, block: 75 } });
  });

  it('GET /stats summarises the last 24 hours', async () => {
    const { body } = await call('GET', '/stats');
    expect(body.total).toBeGreaterThanOrEqual(4);
    expect(body.decided_by.analyst).toBe(1);
    expect(body.rules_latency_ms.p95).toBeGreaterThanOrEqual(body.rules_latency_ms.p50);
  });

  it('POST /simulate runs the replay and validates input', async () => {
    const { status, body } = await call('POST', '/simulate', { seed: 42, size: 5000 });
    expect(status).toBe(200);
    expect(body).toMatchObject({ events: 5000, fraud: 191 });
    expect(body.points).toHaveLength(5000);
    expect((await call('POST', '/simulate', { size: 50 })).status).toBe(400);
  });

  it('returns JSON 404 and 405 for unknown routes and methods', async () => {
    expect((await call('GET', '/events/x/y')).status).toBe(404);
    expect((await call('DELETE', '/score')).status).toBe(405);
  });
});
