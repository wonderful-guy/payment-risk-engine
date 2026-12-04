import { describe, expect, it } from 'vitest';
import { buildRules, decide, RiskEngine } from '../src/engine/engine.js';
import { MemoryHistory } from '../src/engine/history.js';
import {
  amountZScoreRule,
  cardTestingRule,
  disposableEmailRule,
  geoMismatchRule,
  impossibleTravelRule,
  newAccountRule,
  velocityRule,
} from '../src/engine/rules.js';
import type { Rule } from '../src/engine/types.js';
import { DAY, event, MIN, T0 } from './helpers.js';

const velocity = velocityRule({ id: 'v', type: 'velocity', score: 30, params: { dimension: 'card', windowMinutes: 60, maxEvents: 3 } });

describe('velocity rule', () => {
  it('fires only when the count in the window goes over the limit', () => {
    const h = new MemoryHistory();
    for (let i = 0; i < 2; i++) h.record(event({ at: T0 + i * MIN }));
    expect(velocity.evaluate({ event: event({ at: T0 + 5 * MIN }), history: h })).toBeNull(); // 3rd payment, limit 3
    h.record(event({ at: T0 + 5 * MIN }));
    const hit = velocity.evaluate({ event: event({ at: T0 + 6 * MIN }), history: h });
    expect(hit?.score).toBe(30);
    expect(hit?.reason).toBe('4 payments from this card in the last 60 minutes (limit 3)');
  });

  it('forgets payments that slid out of the window', () => {
    const h = new MemoryHistory();
    for (let i = 0; i < 3; i++) h.record(event({ at: T0 + i * MIN }));
    // 61 minutes after the first payment, only two remain in the window.
    expect(velocity.evaluate({ event: event({ at: T0 + 61 * MIN }), history: h })).toBeNull();
  });

  it('counts per key, so another card is not affected', () => {
    const h = new MemoryHistory();
    for (let i = 0; i < 5; i++) h.record(event({ at: T0 + i * MIN }));
    expect(velocity.evaluate({ event: event({ at: T0 + 6 * MIN, card: { last4: '9999' } }), history: h })).toBeNull();
  });

  it('skips events without the dimension', () => {
    const rule = velocityRule({ id: 'd', type: 'velocity', score: 10, params: { dimension: 'device', windowMinutes: 60, maxEvents: 1 } });
    expect(rule.evaluate({ event: event({ device_id: undefined }), history: new MemoryHistory() })).toBeNull();
  });
});

describe('amount z-score rule', () => {
  const rule = amountZScoreRule({ id: 'z', type: 'amount_zscore', score: 40, params: { minHistory: 5, minZ: 4, fullZ: 10, minStdDev: 1000 } });
  const withHistory = (amounts: number[]) => {
    const h = new MemoryHistory();
    amounts.forEach((a, i) => h.record(event({ at: T0 - (i + 1) * DAY, amount: a })));
    return h;
  };

  it('needs enough history', () => {
    expect(rule.evaluate({ event: event({ amount: 900_000 }), history: withHistory([2000, 2100, 1900]) })).toBeNull();
  });

  it('ramps the score from half at minZ to full at fullZ', () => {
    const h = withHistory([2000, 2000, 2000, 2000, 2000, 2000]);
    // sd floor is 1000, so z = (amount - 2000) / 1000.
    expect(rule.evaluate({ event: event({ amount: 5000 }), history: h })).toBeNull(); // z = 3
    expect(rule.evaluate({ event: event({ amount: 6000 }), history: h })?.score).toBe(20); // z = 4
    expect(rule.evaluate({ event: event({ amount: 9000 }), history: h })?.score).toBe(30); // z = 7
    const top = rule.evaluate({ event: event({ amount: 50_000 }), history: h });
    expect(top?.score).toBe(40);
    expect(top?.reason).toBe("Amount $500.00 is 48.0 standard deviations above this customer's average of $20.00");
  });
});

describe('card testing rule', () => {
  const rule = cardTestingRule({
    id: 'ct',
    type: 'card_testing',
    score: 70,
    params: { dimensions: ['card', 'ip'], windowMinutes: 60, smallAmount: 500, minSmallDeclines: 3, largeAmount: 10_000 },
  });

  it('fires on small declines followed by a large attempt', () => {
    const h = new MemoryHistory();
    [100, 200, 300].forEach((a, i) => h.record(event({ at: T0 + i * MIN, amount: a }), 'declined'));
    const hit = rule.evaluate({ event: event({ at: T0 + 10 * MIN, amount: 25_000 }), history: h });
    expect(hit?.score).toBe(70);
    expect(hit?.reason).toContain('3 small declined attempts ($1.00 to $3.00) from this card');
  });

  it('ignores approved small payments and small current amounts', () => {
    const h = new MemoryHistory();
    [100, 200, 300].forEach((a, i) => h.record(event({ at: T0 + i * MIN, amount: a }), 'approved'));
    expect(rule.evaluate({ event: event({ at: T0 + 10 * MIN, amount: 25_000 }), history: h })).toBeNull();
    const h2 = new MemoryHistory();
    [100, 200, 300].forEach((a, i) => h2.record(event({ at: T0 + i * MIN, amount: a }), 'declined'));
    expect(rule.evaluate({ event: event({ at: T0 + 10 * MIN, amount: 900 }), history: h2 })).toBeNull();
  });

  it('catches a fraudster rotating cards from one IP', () => {
    const h = new MemoryHistory();
    ['1111', '2222', '3333'].forEach((l4, i) => h.record(event({ at: T0 + i * MIN, amount: 150, card: { last4: l4 } }), 'declined'));
    const hit = rule.evaluate({ event: event({ at: T0 + 5 * MIN, amount: 40_000, card: { last4: '4444' } }), history: h });
    expect(hit?.evidence.dimension).toBe('ip');
  });
});

describe('geo mismatch rule', () => {
  const rule = geoMismatchRule({ id: 'g', type: 'geo_mismatch', score: 20, params: {} });
  it('compares card country with IP country', () => {
    const h = new MemoryHistory();
    expect(rule.evaluate({ event: event(), history: h })).toBeNull();
    expect(rule.evaluate({ event: event({ card: { country: 'GB' } }), history: h })?.reason).toBe('Card issued in GB, IP located in US');
  });
  it('looks the country up from the BIN and skips without geo', () => {
    const h = new MemoryHistory();
    expect(rule.evaluate({ event: event({ card: { country: undefined }, ip_geo: undefined }), history: h })).toBeNull();
    expect(event({ card: { country: undefined, bin: '424242' } }).cardCountry).toBe('US');
  });
});

describe('new account rule', () => {
  const rule = newAccountRule({ id: 'n', type: 'new_account_high_amount', score: 25, params: { maxAccountAgeDays: 2, minAmount: 30_000 } });
  it('fires for young accounts paying a lot', () => {
    const young = { created_at: new Date(T0 - 3 * 3600_000).toISOString() };
    const h = new MemoryHistory();
    expect(rule.evaluate({ event: event({ customer: young, amount: 45_000 }), history: h })?.reason).toBe('Account created 3 hours ago is paying $450.00');
    expect(rule.evaluate({ event: event({ customer: young, amount: 5000 }), history: h })).toBeNull();
    expect(rule.evaluate({ event: event({ amount: 45_000 }), history: h })).toBeNull();
  });
});

describe('disposable email rule', () => {
  const rule = disposableEmailRule({ id: 'e', type: 'disposable_email', score: 20, params: { extraDomains: ['burner.test'] } });
  it('matches known, extra and sub domains, case insensitive', () => {
    const h = new MemoryHistory();
    expect(rule.evaluate({ event: event({ customer: { email: 'X@Mailinator.com' } }), history: h })?.score).toBe(20);
    expect(rule.evaluate({ event: event({ customer: { email: 'a@burner.test' } }), history: h })).not.toBeNull();
    expect(rule.evaluate({ event: event({ customer: { email: 'a@eu.mailinator.com' } }), history: h })).not.toBeNull();
    expect(rule.evaluate({ event: event(), history: h })).toBeNull();
  });
});

describe('impossible travel rule', () => {
  const rule = impossibleTravelRule({
    id: 'tr',
    type: 'impossible_travel',
    score: 45,
    params: { dimension: 'customer', lookbackMinutes: 1440, maxSpeedKmh: 900, minDistanceKm: 500 },
  });
  const london = { country: 'GB', lat: 51.51, lon: -0.13, city: 'London' };

  it('fires when the trip needs more than the max speed', () => {
    const h = new MemoryHistory();
    h.record(event({ at: T0 }));
    const hit = rule.evaluate({ event: event({ at: T0 + 60 * MIN, ip_geo: london }), history: h });
    expect(hit?.score).toBe(45);
    expect(hit?.reason).toMatch(/^Seen in New York 60 minutes ago, now in London: 5,5\d\d km at 5,5\d\d km\/h$/);
  });

  it('allows the same trip with a flight worth of time, and short hops', () => {
    const h = new MemoryHistory();
    h.record(event({ at: T0 }));
    expect(rule.evaluate({ event: event({ at: T0 + 8 * 60 * MIN, ip_geo: london }), history: h })).toBeNull();
    const boston = { country: 'US', lat: 42.36, lon: -71.06, city: 'Boston' };
    expect(rule.evaluate({ event: event({ at: T0 + 10 * MIN, ip_geo: boston }), history: h })).toBeNull();
  });
});

describe('engine', () => {
  it('maps scores to decisions at the thresholds', () => {
    const t = { review: 40, block: 75 };
    expect([39, 40, 74, 75].map((s) => decide(s, t))).toEqual(['approve', 'review', 'review', 'block']);
  });

  it('sums hits, sorts by score, caps at 100 and survives a failing rule', () => {
    const fixed = (id: string, score: number): Rule => ({ id, name: id, description: '', evaluate: () => ({ ruleId: id, score, reason: id, evidence: {} }) });
    const broken: Rule = { id: 'broken', name: 'broken', description: '', evaluate: () => { throw new Error('boom'); } };
    const errors: string[] = [];
    const engine = new RiskEngine([fixed('a', 30), broken, fixed('b', 60), fixed('c', 25)], { review: 40, block: 75 }, (r) => errors.push(r.id));
    const result = engine.score(event(), new MemoryHistory());
    expect(result.score).toBe(100);
    expect(result.decision).toBe('block');
    expect(result.hits.map((h) => h.ruleId)).toEqual(['b', 'a', 'c']);
    expect(errors).toEqual(['broken']);
  });

  it('mixes JSON configs with hand written rules and drops disabled ones', () => {
    const custom: Rule = { id: 'custom', name: 'Custom', description: '', evaluate: () => null };
    const rules = buildRules([
      { id: 'g', type: 'geo_mismatch', score: 20, params: {} },
      { id: 'off', type: 'geo_mismatch', score: 20, enabled: false, params: {} },
      custom,
    ]);
    expect(rules.map((r) => r.id)).toEqual(['g', 'custom']);
  });
});
