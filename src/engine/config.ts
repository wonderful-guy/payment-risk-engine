import { readFileSync } from 'node:fs';
import defaults from './default-rules.json' with { type: 'json' };
import { DIMENSIONS } from './history.js';
import type { RuleConfig, RuleType } from './rules.js';
import type { Thresholds } from './types.js';

export interface RulesFile {
  thresholds: Thresholds;
  rules: RuleConfig[];
}

type Check = (v: unknown) => boolean;
const num = (min = 0, max = Number.MAX_SAFE_INTEGER): Check => (v) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const dim: Check = (v) => typeof v === 'string' && (DIMENSIONS as readonly string[]).includes(v);
const dims: Check = (v) => Array.isArray(v) && v.length > 0 && v.every(dim);
const strings: Check = (v) => v === undefined || (Array.isArray(v) && v.every((s) => typeof s === 'string'));

// Required params per rule type and how to check them.
const PARAMS: Record<RuleType, Record<string, Check>> = {
  velocity: { dimension: dim, windowMinutes: num(1), maxEvents: num(1) },
  amount_zscore: { minHistory: num(2), minZ: num(0.5), fullZ: num(0.5), minStdDev: num(0) },
  card_testing: { dimensions: dims, windowMinutes: num(1), smallAmount: num(1), minSmallDeclines: num(1), largeAmount: num(1) },
  geo_mismatch: {},
  new_account_high_amount: { maxAccountAgeDays: num(0), minAmount: num(1) },
  disposable_email: { extraDomains: strings },
  impossible_travel: { dimension: dim, lookbackMinutes: num(1), maxSpeedKmh: num(1), minDistanceKm: num(0) },
};

export function validateThresholds(t: unknown): Thresholds {
  const o = t as Partial<Thresholds> | null;
  if (!o || !num(1, 100)(o.review) || !num(1, 100)(o.block) || o.review! >= o.block!) {
    throw new Error('thresholds must be { review, block } with 1 <= review < block <= 100');
  }
  return { review: o.review!, block: o.block! };
}

/** Validates a rules file (already parsed JSON) and returns it typed. Errors name the offending rule. */
export function parseRulesFile(json: unknown): RulesFile {
  if (typeof json !== 'object' || json === null) throw new Error('rules file must be a JSON object');
  const obj = json as { thresholds?: unknown; rules?: unknown };
  const thresholds = validateThresholds(obj.thresholds);
  if (!Array.isArray(obj.rules)) throw new Error('rules must be an array');
  const seen = new Set<string>();
  const rules = obj.rules.map((raw, i): RuleConfig => {
    const r = raw as { id?: unknown; type?: unknown; score?: unknown; enabled?: unknown; params?: unknown };
    const where = `rules[${i}]${typeof r.id === 'string' ? ` (${r.id})` : ''}`;
    if (typeof r.id !== 'string' || !/^[a-z0-9_]{1,64}$/.test(r.id)) throw new Error(`${where}: id must be snake_case`);
    if (seen.has(r.id)) throw new Error(`${where}: duplicate id`);
    seen.add(r.id);
    if (typeof r.type !== 'string' || !(r.type in PARAMS)) {
      throw new Error(`${where}: unknown type "${String(r.type)}". Use one of ${Object.keys(PARAMS).join(', ')}`);
    }
    if (!num(0, 100)(r.score)) throw new Error(`${where}: score must be between 0 and 100`);
    if (r.enabled !== undefined && typeof r.enabled !== 'boolean') throw new Error(`${where}: enabled must be true or false`);
    const params = (r.params ?? {}) as Record<string, unknown>;
    for (const [name, check] of Object.entries(PARAMS[r.type as RuleType])) {
      if (!check(params[name])) throw new Error(`${where}: invalid or missing params.${name}`);
    }
    return { ...(raw as object), params } as RuleConfig;
  });
  return { thresholds, rules };
}

export function defaultRulesFile(): RulesFile {
  return parseRulesFile(structuredClone(defaults));
}

export function loadRulesFile(path: string): RulesFile {
  return parseRulesFile(JSON.parse(readFileSync(path, 'utf8')));
}
