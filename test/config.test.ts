import { describe, expect, it } from 'vitest';
import { defaultRulesFile, parseRulesFile, validateThresholds } from '../src/engine/config.js';

describe('rules file', () => {
  it('ships a valid default with every rule type', () => {
    const f = defaultRulesFile();
    expect(f.thresholds).toEqual({ review: 40, block: 75 });
    expect(new Set(f.rules.map((r) => r.type))).toEqual(
      new Set(['velocity', 'amount_zscore', 'card_testing', 'geo_mismatch', 'new_account_high_amount', 'disposable_email', 'impossible_travel']),
    );
  });

  it('names the broken rule in errors', () => {
    const base = { thresholds: { review: 40, block: 75 } };
    expect(() => parseRulesFile({ ...base, rules: [{ id: 'x', type: 'nope', score: 1 }] })).toThrow('rules[0] (x): unknown type "nope"');
    expect(() =>
      parseRulesFile({ ...base, rules: [{ id: 'v', type: 'velocity', score: 10, params: { dimension: 'planet', windowMinutes: 5, maxEvents: 2 } }] }),
    ).toThrow('rules[0] (v): invalid or missing params.dimension');
    expect(() =>
      parseRulesFile({ ...base, rules: [{ id: 'g', type: 'geo_mismatch', score: 1 }, { id: 'g', type: 'geo_mismatch', score: 1 }] }),
    ).toThrow('rules[1] (g): duplicate id');
    expect(() => parseRulesFile({ ...base, rules: [{ id: 'g', type: 'geo_mismatch', score: 140 }] })).toThrow('score must be between 0 and 100');
  });

  it('requires review below block', () => {
    expect(validateThresholds({ review: 30, block: 80 })).toEqual({ review: 30, block: 80 });
    for (const bad of [{ review: 80, block: 80 }, { review: 0, block: 50 }, { review: 10, block: 101 }, null, { review: '40', block: 75 }]) {
      expect(() => validateThresholds(bad)).toThrow();
    }
  });
});
