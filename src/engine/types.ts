/** A payment as the merchant sends it to POST /score. Amounts are minor units. */
export interface PaymentEvent {
  id: string;
  /** ISO 8601. Windows are measured against this time, not the server clock. */
  timestamp: string;
  amount: number;
  currency: string;
  customer: {
    id: string;
    email: string;
    phone?: string;
    /** When the customer account was created (ISO 8601). */
    created_at: string;
  };
  card: {
    /** First 6 digits. The engine never needs the full card number. */
    bin: string;
    last4: string;
    /** Stable id for the card from your processor. Defaults to bin + last4. */
    fingerprint?: string;
    /** Issuing country (ISO 3166 alpha-2). Looked up from the BIN when missing. */
    country?: string;
  };
  ip: string;
  /** Geolocation of the IP from your GeoIP provider. Geo rules skip when missing. */
  ip_geo?: Geo;
  device_id?: string;
  merchant?: string;
  /** Free text such as an order note. Masked before any LLM call. */
  description?: string;
}

export interface Geo {
  country: string;
  lat: number;
  lon: number;
  city?: string;
}

export type AuthResult = 'approved' | 'declined' | 'pending';
export type Decision = 'approve' | 'review' | 'block';
export type Dimension = 'card' | 'email' | 'ip' | 'device' | 'customer';

/** The event after normalization: parsed time and the keys windows are counted on. */
export interface NormalizedEvent {
  id: string;
  ts: number;
  amount: number;
  currency: string;
  keys: Record<Dimension, string | undefined>;
  customerId: string;
  email: string;
  emailDomain: string;
  accountCreatedTs: number;
  cardBin: string;
  cardCountry: string | undefined;
  geo: Geo | undefined;
  raw: PaymentEvent;
}

/** What history remembers about a past payment. */
export interface PastEvent {
  id: string;
  ts: number;
  amount: number;
  authResult: AuthResult;
  geo?: Geo | undefined;
}

export interface RuleHit {
  ruleId: string;
  score: number;
  /** One sentence a reviewer can read without looking at code. */
  reason: string;
  evidence: Record<string, unknown>;
}

export interface RuleContext {
  event: NormalizedEvent;
  history: History;
}

/** A rule is a plain object. Write your own in TypeScript or build one from JSON. */
export interface Rule {
  id: string;
  name: string;
  description: string;
  evaluate(ctx: RuleContext): RuleHit | null;
}

export interface Thresholds {
  /** Score at or above this goes to review. */
  review: number;
  /** Score at or above this is blocked. */
  block: number;
}

export interface ScoreResult {
  score: number;
  decision: Decision;
  hits: RuleHit[];
  latencyMs: number;
}

export interface RunningStats {
  count: number;
  mean: number;
  /** Sum of squared differences from the mean (Welford's M2). */
  m2: number;
}

/**
 * Remembers past payments for sliding window rules. Windows are half open:
 * events(dim, key, from, to) returns events with from <= ts < to, oldest first.
 */
export interface History {
  events(dimension: Dimension, key: string, fromTs: number, toTs: number): PastEvent[];
  customerStats(customerId: string): RunningStats;
  record(event: NormalizedEvent, authResult?: AuthResult): void;
  setAuthResult(eventId: string, authResult: AuthResult): void;
}
