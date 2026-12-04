import { DISPOSABLE_DOMAINS, isDisposable } from './disposable-domains.js';
import { duration, money, plural } from './format.js';
import { haversineKm } from './geo.js';
import { stdDev } from './stats.js';
import type { Dimension, Rule, RuleContext, RuleHit } from './types.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const DIMENSION_LABEL: Record<Dimension, string> = {
  card: 'this card',
  email: 'this email',
  ip: 'this IP address',
  device: 'this device',
  customer: 'this customer',
};

// ---------------------------------------------------------------------------
// Rule parameters. Each rule type has a typed config, so a JSON rules file
// and a TypeScript rules file describe exactly the same thing.
// ---------------------------------------------------------------------------

interface Base {
  id: string;
  name?: string;
  enabled?: boolean;
  /** Score contribution when the rule fires (0 to 100). */
  score: number;
}

export interface VelocityConfig extends Base {
  type: 'velocity';
  params: { dimension: Dimension; windowMinutes: number; maxEvents: number };
}

export interface AmountZScoreConfig extends Base {
  type: 'amount_zscore';
  /** score is the maximum; it ramps from half at minZ to full at fullZ. */
  params: { minHistory: number; minZ: number; fullZ: number; minStdDev: number };
}

export interface CardTestingConfig extends Base {
  type: 'card_testing';
  params: {
    dimensions: Dimension[];
    windowMinutes: number;
    smallAmount: number;
    minSmallDeclines: number;
    largeAmount: number;
  };
}

export interface GeoMismatchConfig extends Base {
  type: 'geo_mismatch';
  params: Record<string, never>;
}

export interface NewAccountConfig extends Base {
  type: 'new_account_high_amount';
  params: { maxAccountAgeDays: number; minAmount: number };
}

export interface DisposableEmailConfig extends Base {
  type: 'disposable_email';
  params: { extraDomains?: string[] };
}

export interface ImpossibleTravelConfig extends Base {
  type: 'impossible_travel';
  params: { dimension: Dimension; lookbackMinutes: number; maxSpeedKmh: number; minDistanceKm: number };
}

export type RuleConfig =
  | VelocityConfig
  | AmountZScoreConfig
  | CardTestingConfig
  | GeoMismatchConfig
  | NewAccountConfig
  | DisposableEmailConfig
  | ImpossibleTravelConfig;

export type RuleType = RuleConfig['type'];

const hit = (ruleId: string, score: number, reason: string, evidence: Record<string, unknown>): RuleHit => ({
  ruleId,
  score: Math.round(score),
  reason,
  evidence,
});

// ---------------------------------------------------------------------------
// Rule factories
// ---------------------------------------------------------------------------

/** Too many payments from one card, email, IP or device in a sliding window. */
export function velocityRule(c: VelocityConfig): Rule {
  const { dimension, windowMinutes, maxEvents } = c.params;
  return {
    id: c.id,
    name: c.name ?? `Velocity: ${dimension} per ${duration(windowMinutes)}`,
    description: `More than ${maxEvents} payments from one ${dimension} within ${duration(windowMinutes)}.`,
    evaluate({ event, history }: RuleContext) {
      const key = event.keys[dimension];
      if (!key) return null;
      const prior = history.events(dimension, key, event.ts - windowMinutes * MINUTE, event.ts).length;
      const count = prior + 1;
      if (count <= maxEvents) return null;
      return hit(
        c.id,
        c.score,
        `${plural(count, 'payment')} from ${DIMENSION_LABEL[dimension]} in the last ${duration(windowMinutes)} (limit ${maxEvents})`,
        { dimension, count, windowMinutes, maxEvents },
      );
    },
  };
}

/** Amount far above what this customer usually spends. */
export function amountZScoreRule(c: AmountZScoreConfig): Rule {
  const { minHistory, minZ, fullZ, minStdDev } = c.params;
  return {
    id: c.id,
    name: c.name ?? 'Unusual amount for this customer',
    description: `Amount is at least ${minZ} standard deviations above the customer's average (needs ${minHistory} past payments).`,
    evaluate({ event, history }: RuleContext) {
      const stats = history.customerStats(event.customerId);
      if (stats.count < minHistory) return null;
      // A floor on the deviation stops customers who always pay the same
      // amount from tripping the rule on a small change.
      const sd = Math.max(stdDev(stats), minStdDev, stats.mean * 0.1);
      const z = (event.amount - stats.mean) / sd;
      if (z < minZ) return null;
      const ramp = Math.min(1, (z - minZ) / Math.max(fullZ - minZ, 0.0001));
      return hit(
        c.id,
        c.score * (0.5 + 0.5 * ramp),
        `Amount ${money(event.amount, event.currency)} is ${z.toFixed(1)} standard deviations above this customer's average of ${money(Math.round(stats.mean), event.currency)}`,
        { z: Number(z.toFixed(2)), mean: Math.round(stats.mean), stdDev: Math.round(sd), history: stats.count },
      );
    },
  };
}

/** Several small declined attempts, then a large one: someone testing stolen cards. */
export function cardTestingRule(c: CardTestingConfig): Rule {
  const { dimensions, windowMinutes, smallAmount, minSmallDeclines, largeAmount } = c.params;
  return {
    id: c.id,
    name: c.name ?? 'Card testing pattern',
    description: `At least ${minSmallDeclines} declined attempts of ${money(smallAmount, 'USD')} or less within ${duration(windowMinutes)}, followed by ${money(largeAmount, 'USD')} or more.`,
    evaluate({ event, history }: RuleContext) {
      if (event.amount < largeAmount) return null;
      for (const dimension of dimensions) {
        const key = event.keys[dimension];
        if (!key) continue;
        const small = history
          .events(dimension, key, event.ts - windowMinutes * MINUTE, event.ts)
          .filter((e) => e.authResult === 'declined' && e.amount <= smallAmount);
        if (small.length < minSmallDeclines) continue;
        const amounts = small.map((e) => e.amount);
        return hit(
          c.id,
          c.score,
          `${plural(small.length, 'small declined attempt')} (${money(Math.min(...amounts), event.currency)} to ${money(Math.max(...amounts), event.currency)}) from ${DIMENSION_LABEL[dimension]} in the last ${duration(windowMinutes)}, now ${money(event.amount, event.currency)}`,
          { dimension, declines: small.length, windowMinutes },
        );
      }
      return null;
    },
  };
}

/** Card issued in one country, IP located in another. */
export function geoMismatchRule(c: GeoMismatchConfig): Rule {
  return {
    id: c.id,
    name: c.name ?? 'Card country differs from IP country',
    description: 'The BIN country of the card is not the country of the IP address.',
    evaluate({ event }: RuleContext) {
      const cardCountry = event.cardCountry;
      const ipCountry = event.geo?.country.toUpperCase();
      if (!cardCountry || !ipCountry || cardCountry === ipCountry) return null;
      return hit(c.id, c.score, `Card issued in ${cardCountry}, IP located in ${ipCountry}`, { cardCountry, ipCountry });
    },
  };
}

/** Large payment from an account created recently. */
export function newAccountRule(c: NewAccountConfig): Rule {
  const { maxAccountAgeDays, minAmount } = c.params;
  return {
    id: c.id,
    name: c.name ?? 'New account, high amount',
    description: `Account younger than ${plural(maxAccountAgeDays, 'day')} paying ${money(minAmount, 'USD')} or more.`,
    evaluate({ event }: RuleContext) {
      const ageMs = event.ts - event.accountCreatedTs;
      if (ageMs > maxAccountAgeDays * DAY || event.amount < minAmount) return null;
      const age = Math.max(0, ageMs / MINUTE);
      return hit(
        c.id,
        c.score,
        `Account created ${duration(age)} ago is paying ${money(event.amount, event.currency)}`,
        { accountAgeMinutes: Math.round(age), amount: event.amount },
      );
    },
  };
}

export function disposableEmailRule(c: DisposableEmailConfig): Rule {
  const list = new Set([...DISPOSABLE_DOMAINS, ...(c.params.extraDomains ?? []).map((d) => d.toLowerCase())]);
  return {
    id: c.id,
    name: c.name ?? 'Disposable email domain',
    description: 'The email address uses a throwaway email service.',
    evaluate({ event }: RuleContext) {
      if (!isDisposable(event.emailDomain, list)) return null;
      return hit(c.id, c.score, `Email uses the disposable domain ${event.emailDomain}`, { domain: event.emailDomain });
    },
  };
}

/** Two payments farther apart than anyone could travel in the time between them. */
export function impossibleTravelRule(c: ImpossibleTravelConfig): Rule {
  const { dimension, lookbackMinutes, maxSpeedKmh, minDistanceKm } = c.params;
  return {
    id: c.id,
    name: c.name ?? 'Impossible travel',
    description: `Consecutive payments from the same ${dimension} that would need travel faster than ${maxSpeedKmh} km/h.`,
    evaluate({ event, history }: RuleContext) {
      const key = event.keys[dimension];
      if (!key || !event.geo) return null;
      const past = history.events(dimension, key, event.ts - lookbackMinutes * MINUTE, event.ts);
      for (let i = past.length - 1; i >= 0; i--) {
        const prev = past[i]!;
        if (!prev.geo) continue;
        const km = haversineKm(prev.geo, event.geo);
        if (km < minDistanceKm) return null;
        const hours = Math.max((event.ts - prev.ts) / 3_600_000, 1 / 60); // at least one minute
        const speed = km / hours;
        if (speed <= maxSpeedKmh) return null;
        const from = prev.geo.city ?? prev.geo.country;
        const to = event.geo.city ?? event.geo.country;
        return hit(
          c.id,
          c.score,
          `Seen in ${from} ${duration((event.ts - prev.ts) / MINUTE)} ago, now in ${to}: ${Math.round(km).toLocaleString('en-US')} km at ${Math.round(speed).toLocaleString('en-US')} km/h`,
          { km: Math.round(km), speedKmh: Math.round(speed), minutes: Math.round((event.ts - prev.ts) / MINUTE) },
        );
      }
      return null;
    },
  };
}

/** Builds a rule object from its config. */
export function createRule(config: RuleConfig): Rule {
  switch (config.type) {
    case 'velocity':
      return velocityRule(config);
    case 'amount_zscore':
      return amountZScoreRule(config);
    case 'card_testing':
      return cardTestingRule(config);
    case 'geo_mismatch':
      return geoMismatchRule(config);
    case 'new_account_high_amount':
      return newAccountRule(config);
    case 'disposable_email':
      return disposableEmailRule(config);
    case 'impossible_travel':
      return impossibleTravelRule(config);
  }
}
