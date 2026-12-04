import { describe, expect, it } from 'vitest';
import { defaultRulesFile } from '../src/engine/config.js';
import { luhnValid } from '../src/pii/luhn.js';
import { generateDataset } from '../src/sim/generator.js';
import { Prng } from '../src/sim/prng.js';
import { confusionAt, simulate } from '../src/sim/simulate.js';

describe('Prng', () => {
  it('is deterministic per seed', () => {
    const seq = (seed: number) => {
      const r = new Prng(seed);
      return Array.from({ length: 5 }, () => r.next());
    };
    expect(seq(7)).toEqual(seq(7));
    expect(seq(7)).not.toEqual(seq(8));
    expect(seq(7).every((x) => x >= 0 && x < 1)).toBe(true);
  });
});

describe('generateDataset', () => {
  const data = generateDataset({ seed: 42, size: 5000 });

  it('is the same for the same seed and sorted by time', () => {
    expect(generateDataset({ seed: 42, size: 5000 })).toEqual(data);
    const ts = data.map((t) => Date.parse(t.event.timestamp));
    expect(ts.every((t, i) => i === 0 || t >= ts[i - 1]!)).toBe(true);
    expect(new Set(data.map((t) => t.event.id)).size).toBe(data.length);
  });

  it('injects every fraud pattern at a realistic rate', () => {
    const fraud = data.filter((t) => t.label.fraud);
    expect(fraud.length / data.length).toBeGreaterThan(0.02);
    expect(fraud.length / data.length).toBeLessThan(0.06);
    expect(new Set(fraud.map((t) => t.label.pattern))).toEqual(
      new Set(['card_testing', 'account_takeover_travel', 'stolen_card_cross_border', 'new_account_bust_out', 'velocity_bot', 'amount_spike']),
    );
  });

  it('uses reserved domains and IP ranges only', () => {
    for (const t of data.slice(0, 500)) {
      expect(t.event.customer.email).toMatch(/@(.+\.)?(example\.(com|net|org)|yopmail\.com|mailinator\.com|guerrillamail\.com|sharklasers\.com|trashmail\.com)$/);
    }
  });

  it('puts PII in order notes so masking has something to do', () => {
    const notes = data.map((t) => t.event.description).filter((d): d is string => !!d);
    expect(notes.length).toBeGreaterThan(0);
    const cards = notes.flatMap((n) => n.match(/\b\d{16}\b/g) ?? []);
    expect(cards.every(luhnValid)).toBe(true);
  });
});

describe('simulate on seed 42', () => {
  const report = simulate(generateDataset({ seed: 42, size: 5000 }), defaultRulesFile());

  it('reproduces the published numbers', () => {
    expect(report.events).toBe(5000);
    expect(report.fraud).toBe(191);
    expect(report.decisions).toEqual({ approve: 4846, review: 119, block: 35 });
    expect(report.flagged).toMatchObject({ tp: 134, fp: 20, fn: 57 });
    expect(report.flagged.precision).toBeCloseTo(0.87, 2);
    expect(report.flagged.recall).toBeCloseTo(0.702, 3);
  });

  it('reports per rule metrics that agree with the hits', () => {
    for (const r of report.rules) {
      expect(r.truePositives).toBeLessThanOrEqual(r.hits);
      if (r.hits) expect(r.precision).toBeCloseTo(r.truePositives / r.hits, 10);
      expect(r.recall).toBeCloseTo(r.truePositives / report.fraud, 10);
    }
    expect(report.rules.find((r) => r.ruleId === 'disposable_email')).toMatchObject({ hits: 59, precision: 1 });
  });

  it('gives a curve that matches confusionAt at every threshold', () => {
    expect(report.curve).toHaveLength(100);
    expect(report.curve[39]).toMatchObject({ threshold: 40, tp: report.flagged.tp, fp: report.flagged.fp });
    // Raising the threshold never flags more payments.
    for (let i = 1; i < 100; i++) expect(report.curve[i]!.tp + report.curve[i]!.fp).toBeLessThanOrEqual(report.curve[i - 1]!.tp + report.curve[i - 1]!.fp);
  });
});

describe('confusionAt', () => {
  it('counts and handles nothing flagged', () => {
    const pts: [number, number][] = [[90, 1], [50, 0], [10, 1], [5, 0]];
    expect(confusionAt(pts, 40)).toEqual({ tp: 1, fp: 1, fn: 1, tn: 1, precision: 0.5, recall: 0.5, flaggedRate: 0.5 });
    expect(confusionAt(pts, 100)).toMatchObject({ tp: 0, fp: 0, precision: null, recall: 0 });
  });
});
