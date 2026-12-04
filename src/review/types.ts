import type { Decision } from '../engine/types.js';

/** What the rules found, in a shape a model can read. Built by buildCase, masked before sending. */
export interface ReviewCase {
  payment: {
    amount: string;
    amount_minor: number;
    currency: string;
    merchant?: string;
    description?: string;
    timestamp: string;
  };
  customer: {
    email: string;
    phone?: string;
    account_age_days: number;
    past_payments: number;
    average_amount_minor: number;
  };
  card: { card_country?: string; card_ref: string };
  network: { ip: string; ip_country?: string; device_seen_before: boolean };
  risk: {
    score: number;
    rule_decision: Decision;
    thresholds: { review: number; block: number };
    signals: { rule_id: string; score: number; reason: string }[];
  };
}

export interface Verdict {
  decision: Decision;
  reason: string;
}

/** A second opinion on cases the rules sent to review. */
export interface Reviewer {
  readonly name: string;
  review(maskedCase: ReviewCase): Promise<Verdict>;
}

export interface SecondOpinion {
  provider: string;
  suggested: Decision | null;
  /** Reason with tokens replaced by the real values, for the analyst. */
  reason: string;
  /** Reason exactly as the reviewer wrote it (tokens only). */
  masked_reason: string;
  applied: boolean;
  note: string;
  latency_ms: number;
  /** The payload that left the server. Contains tokens, never raw PII. */
  masked_case: ReviewCase | null;
}
