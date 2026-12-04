import { money } from '../engine/format.js';
import type { History, NormalizedEvent, ScoreResult, Thresholds } from '../engine/types.js';
import type { ReviewCase } from './types.js';

const DAY = 86_400_000;

/** Collects what a reviewer needs to know. Still contains raw PII: mask it before it leaves. */
export function buildCase(event: NormalizedEvent, result: ScoreResult, thresholds: Thresholds, history: History): ReviewCase {
  const stats = history.customerStats(event.customerId);
  const device = event.keys.device;
  const raw = event.raw;
  return {
    payment: {
      amount: money(event.amount, event.currency),
      amount_minor: event.amount,
      currency: event.currency,
      ...(raw.merchant ? { merchant: raw.merchant } : {}),
      ...(raw.description ? { description: raw.description } : {}),
      timestamp: raw.timestamp,
    },
    customer: {
      email: event.email,
      ...(raw.customer.phone ? { phone: raw.customer.phone } : {}),
      account_age_days: Math.max(0, Math.floor((event.ts - event.accountCreatedTs) / DAY)),
      past_payments: stats.count,
      average_amount_minor: Math.round(stats.mean),
    },
    // bin + last4 is allowed to be shown under PCI DSS, but the model has no
    // use for it. A token still lets it notice the same card twice.
    card: { ...(event.cardCountry ? { card_country: event.cardCountry } : {}), card_ref: `${raw.card.bin}******${raw.card.last4}` },
    network: {
      ip: raw.ip,
      ...(event.geo ? { ip_country: event.geo.country } : {}),
      device_seen_before: device ? history.events('device', device, 0, event.ts).length > 0 : false,
    },
    risk: {
      score: result.score,
      rule_decision: result.decision,
      thresholds: { review: thresholds.review, block: thresholds.block },
      signals: result.hits.map((h) => ({ rule_id: h.ruleId, score: h.score, reason: h.reason })),
    },
  };
}
