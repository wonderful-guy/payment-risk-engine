import { describe, expect, it } from 'vitest';
import { MemoryHistory } from '../src/engine/history.js';
import { stdDev } from '../src/engine/stats.js';
import type { History } from '../src/engine/types.js';
import { openDb } from '../src/server/db.js';
import { SqliteHistory } from '../src/server/sqlite-history.js';
import { event, MIN, T0 } from './helpers.js';

// Both implementations must behave the same, so they share one suite.
const impls: [string, () => History][] = [
  ['MemoryHistory', () => new MemoryHistory()],
  ['SqliteHistory', () => new SqliteHistory(openDb(':memory:'))],
];

describe.each(impls)('%s', (_name, make) => {
  it('returns a half open window [from, to), oldest first', () => {
    const h = make();
    for (const m of [0, 10, 20, 30]) h.record(event({ id: `e${m}`, at: T0 + m * MIN }));
    const ids = h.events('card', '424242*4242', T0 + 10 * MIN, T0 + 30 * MIN).map((e) => e.id);
    expect(ids).toEqual(['e10', 'e20']);
  });

  it('keeps order when events arrive out of order', () => {
    const h = make();
    for (const m of [20, 0, 10]) h.record(event({ id: `e${m}`, at: T0 + m * MIN }));
    expect(h.events('customer', 'cus_1', T0, T0 + 60 * MIN).map((e) => e.id)).toEqual(['e0', 'e10', 'e20']);
  });

  it('indexes every dimension separately', () => {
    const h = make();
    h.record(event({ id: 'a', ip: '203.0.113.1', device_id: 'dev_x' }));
    expect(h.events('ip', '203.0.113.1', 0, T0 + 1).map((e) => e.id)).toEqual(['a']);
    expect(h.events('device', 'dev_x', 0, T0 + 1)).toHaveLength(1);
    expect(h.events('email', 'ana.silva@example.com', 0, T0 + 1)).toHaveLength(1);
    expect(h.events('ip', '203.0.113.2', 0, T0 + 1)).toEqual([]);
  });

  it('keeps geo and updates the auth result later', () => {
    const h = make();
    h.record(event({ id: 'p' }));
    h.setAuthResult('p', 'declined');
    const [e] = h.events('card', '424242*4242', 0, T0 + 1);
    expect(e?.authResult).toBe('declined');
    expect(e?.geo).toMatchObject({ country: 'US', city: 'New York' });
  });

  it('tracks running mean and deviation per customer', () => {
    const h = make();
    [1000, 2000, 3000, 4000].forEach((a, i) => h.record(event({ id: `s${i}`, at: T0 + i, amount: a })));
    const s = h.customerStats('cus_1');
    expect(s.count).toBe(4);
    expect(s.mean).toBe(2500);
    expect(stdDev(s)).toBeCloseTo(1290.99, 1); // sample standard deviation
    expect(h.customerStats('nobody').count).toBe(0);
  });
});

describe('SqliteHistory specifics', () => {
  it('ignores a retried event id so stats are not counted twice', () => {
    const h = new SqliteHistory(openDb(':memory:'));
    h.record(event({ id: 'same', amount: 1000 }));
    h.record(event({ id: 'same', amount: 1000 }));
    expect(h.customerStats('cus_1').count).toBe(1);
  });
});

describe('MemoryHistory retention', () => {
  it('drops events older than the retention period', () => {
    const h = new MemoryHistory(60 * MIN);
    h.record(event({ id: 'old', at: T0 }));
    h.record(event({ id: 'new', at: T0 + 120 * MIN }));
    expect(h.events('card', '424242*4242', 0, T0 + 200 * MIN).map((e) => e.id)).toEqual(['new']);
  });
});
