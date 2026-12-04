import { binCountry } from './bins.js';
import { addSample, emptyStats } from './stats.js';
import type { AuthResult, Dimension, History, NormalizedEvent, PastEvent, PaymentEvent, RunningStats } from './types.js';

export const DIMENSIONS: readonly Dimension[] = ['card', 'email', 'ip', 'device', 'customer'];

export function cardKey(card: PaymentEvent['card']): string {
  return card.fingerprint ?? `${card.bin}*${card.last4}`;
}

export function normalizeEvent(raw: PaymentEvent): NormalizedEvent {
  const email = raw.customer.email.trim().toLowerCase();
  return {
    id: raw.id,
    ts: Date.parse(raw.timestamp),
    amount: raw.amount,
    currency: raw.currency.toUpperCase(),
    keys: {
      card: cardKey(raw.card),
      email,
      ip: raw.ip,
      device: raw.device_id,
      customer: raw.customer.id,
    },
    customerId: raw.customer.id,
    email,
    emailDomain: email.slice(email.lastIndexOf('@') + 1),
    accountCreatedTs: Date.parse(raw.customer.created_at),
    cardBin: raw.card.bin,
    cardCountry: raw.card.country?.toUpperCase() ?? binCountry(raw.card.bin),
    geo: raw.ip_geo,
    raw,
  };
}

/** First index in a ts sorted array whose ts is >= target. */
function lowerBound(list: PastEvent[], target: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (list[mid]!.ts < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * In-memory sliding windows. Each key keeps its events sorted by time, so a
 * window query is two binary searches and a slice. Events older than the
 * retention period are dropped as new ones arrive, which bounds memory.
 * Used by the simulator and tests; the server uses the SQLite version.
 */
export class MemoryHistory implements History {
  private readonly byKey = new Map<string, PastEvent[]>();
  private readonly byId = new Map<string, PastEvent>();
  private readonly stats = new Map<string, RunningStats>();

  constructor(private readonly retentionMs = 30 * 24 * 3600 * 1000) {}

  events(dimension: Dimension, key: string, fromTs: number, toTs: number): PastEvent[] {
    const list = this.byKey.get(`${dimension}:${key}`);
    if (!list) return [];
    return list.slice(lowerBound(list, fromTs), lowerBound(list, toTs));
  }

  customerStats(customerId: string): RunningStats {
    return this.stats.get(customerId) ?? emptyStats();
  }

  record(event: NormalizedEvent, authResult: AuthResult = 'pending'): void {
    const past: PastEvent = { id: event.id, ts: event.ts, amount: event.amount, authResult, geo: event.geo };
    this.byId.set(event.id, past);
    for (const dim of DIMENSIONS) {
      const key = event.keys[dim];
      if (!key) continue;
      const k = `${dim}:${key}`;
      let list = this.byKey.get(k);
      if (!list) this.byKey.set(k, (list = []));
      // Events usually arrive in order, so this is almost always a push.
      const at = list.length && list[list.length - 1]!.ts > past.ts ? lowerBound(list, past.ts + 1) : list.length;
      list.splice(at, 0, past);
      const cutoff = past.ts - this.retentionMs;
      if (list[0]!.ts < cutoff) {
        const drop = lowerBound(list, cutoff);
        for (const old of list.splice(0, drop)) if (dim === 'customer') this.byId.delete(old.id);
      }
    }
    this.stats.set(event.customerId, addSample(this.customerStats(event.customerId), event.amount));
  }

  setAuthResult(eventId: string, authResult: AuthResult): void {
    const past = this.byId.get(eventId);
    if (past) past.authResult = authResult;
  }
}
