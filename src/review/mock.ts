import type { Reviewer, ReviewCase, Verdict } from './types.js';

const STRONG = new Set(['card_testing', 'impossible_travel']);

/**
 * Deterministic stand-in for an LLM, used in demo mode and tests. It reads
 * the same masked case a real model would get and follows a few fixed
 * judgments, so the review flow works end to end without any API key.
 */
export class MockReviewer implements Reviewer {
  readonly name = 'mock';

  async review(c: ReviewCase): Promise<Verdict> {
    const ids = new Set(c.risk.signals.map((s) => s.rule_id));
    const strong = c.risk.signals.find((s) => STRONG.has(s.rule_id));
    if (strong) return { decision: 'block', reason: `Strong fraud signal: ${strong.reason}.` };

    if (ids.has('disposable_email') && c.customer.account_age_days < 2 && c.customer.past_payments === 0) {
      return {
        decision: 'block',
        reason: `Brand new account (${c.customer.email}) on a throwaway email with no payment history, paying ${c.payment.amount}.`,
      };
    }

    const onlySoft = [...ids].every((id) => id === 'bin_ip_country_mismatch' || id.endsWith('_velocity_24h'));
    if (onlySoft && c.customer.past_payments >= 5 && c.network.device_seen_before) {
      return {
        decision: 'approve',
        reason: `Returning customer with ${c.customer.past_payments} past payments on a known device. The country mismatch alone looks like travel.`,
      };
    }
    return { decision: 'review', reason: 'Signals point both ways. Leaving this for an analyst.' };
  }
}
