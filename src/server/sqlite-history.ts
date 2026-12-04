import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { addSample, emptyStats } from '../engine/stats.js';
import type { AuthResult, Dimension, History, NormalizedEvent, PastEvent, RunningStats } from '../engine/types.js';

interface Row {
  id: string;
  ts: number;
  amount: number;
  auth_result: AuthResult;
  geo_country: string | null;
  geo_lat: number | null;
  geo_lon: number | null;
  geo_city: string | null;
}

const toPast = (r: Row): PastEvent => ({
  id: r.id,
  ts: r.ts,
  amount: r.amount,
  authResult: r.auth_result,
  geo:
    r.geo_country !== null && r.geo_lat !== null && r.geo_lon !== null
      ? { country: r.geo_country, lat: r.geo_lat, lon: r.geo_lon, ...(r.geo_city ? { city: r.geo_city } : {}) }
      : undefined,
});

/**
 * Sliding windows on SQLite. Each dimension has an index on (key, ts), so a
 * window query is one index range scan. Survives restarts, unlike the
 * in-memory version, and behaves the same (both pass the same tests).
 */
export class SqliteHistory implements History {
  private readonly windowQueries: Record<Dimension, StatementSync>;
  private readonly insert: StatementSync;
  private readonly statsGet: StatementSync;
  private readonly statsPut: StatementSync;
  private readonly authPut: StatementSync;

  constructor(private readonly db: DatabaseSync) {
    const q = (col: string) =>
      db.prepare(
        `SELECT id, ts, amount, auth_result, geo_country, geo_lat, geo_lon, geo_city
           FROM history WHERE ${col} = ? AND ts >= ? AND ts < ? ORDER BY ts, rowid`,
      );
    this.windowQueries = { card: q('card'), email: q('email'), ip: q('ip'), device: q('device'), customer: q('customer') };
    this.insert = db.prepare(
      `INSERT OR IGNORE INTO history (id, ts, amount, auth_result, card, email, ip, device, customer, geo_country, geo_lat, geo_lon, geo_city)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.statsGet = db.prepare('SELECT count, mean, m2 FROM customer_stats WHERE customer_id = ?');
    this.statsPut = db.prepare(
      `INSERT INTO customer_stats (customer_id, count, mean, m2) VALUES (?, ?, ?, ?)
       ON CONFLICT (customer_id) DO UPDATE SET count = excluded.count, mean = excluded.mean, m2 = excluded.m2`,
    );
    this.authPut = db.prepare('UPDATE history SET auth_result = ? WHERE id = ?');
  }

  events(dimension: Dimension, key: string, fromTs: number, toTs: number): PastEvent[] {
    return (this.windowQueries[dimension].all(key, fromTs, toTs) as unknown as Row[]).map(toPast);
  }

  customerStats(customerId: string): RunningStats {
    return (this.statsGet.get(customerId) as RunningStats | undefined) ?? emptyStats();
  }

  record(event: NormalizedEvent, authResult: AuthResult = 'pending'): void {
    const g = event.geo;
    const res = this.insert.run(
      event.id, event.ts, event.amount, authResult,
      event.keys.card ?? null, event.keys.email ?? null, event.keys.ip ?? null, event.keys.device ?? null, event.keys.customer ?? null,
      g?.country ?? null, g?.lat ?? null, g?.lon ?? null, g?.city ?? null,
    );
    if (res.changes === 0) return; // already recorded (a retried event id)
    const s = addSample(this.customerStats(event.customerId), event.amount);
    this.statsPut.run(event.customerId, s.count, s.mean, s.m2);
  }

  setAuthResult(eventId: string, authResult: AuthResult): void {
    this.authPut.run(authResult, eventId);
  }

  /** Drops window data older than the cutoff. Customer stats are kept. */
  prune(beforeTs: number): number {
    return Number(this.db.prepare('DELETE FROM history WHERE ts < ?').run(beforeTs).changes);
  }
}
