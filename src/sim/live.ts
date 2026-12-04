import type { AuthResult, PaymentEvent } from '../engine/types.js';
import { CITIES, HOME_WEIGHTS } from './places.js';
import { cityIn, ipIn, MERCHANTS, newCard, SAFE_DOMAINS, THROWAWAY, type Customer, type FraudPattern } from './generator.js';
import { Prng } from './prng.js';

export interface LiveTransaction {
  event: PaymentEvent;
  /** What the simulated processor would answer if the payment is not blocked. */
  auth_result: AuthResult;
  pattern: FraudPattern | 'legit';
}

const MIN = 60_000;

/**
 * Endless demo traffic for the dashboard. Mostly returning customers buying
 * as usual, with fraud bursts mixed in. Unlike the replayed dataset, times
 * are "now", so attacks unfold in real time on the live feed.
 */
export class LiveTraffic {
  private readonly rng: Prng;
  private readonly queue: { at: number; tx: LiveTransaction }[] = [];
  private seq = 0;

  constructor(
    private readonly customers: Customer[],
    seed = Date.now() & 0xffffffff,
  ) {
    this.rng = new Prng(seed);
  }

  /** Next transaction due at time now, if any. Call on a timer. */
  next(now: number): LiveTransaction | undefined {
    this.queue.sort((a, b) => a.at - b.at);
    if (this.queue.length && this.queue[0]!.at <= now) return this.withTime(this.queue.shift()!.tx, now);
    if (this.queue.length === 0 && this.rng.chance(0.08)) this.planAttack(now);
    return this.withTime(this.everyday(), now);
  }

  private withTime(tx: LiveTransaction, now: number): LiveTransaction {
    tx.event.timestamp = new Date(now).toISOString();
    return tx;
  }

  private id(): string {
    return `live_${Date.now().toString(36)}_${(++this.seq).toString(36)}`;
  }

  private build(c: Customer, amount: number, where = c.home, extra: Partial<PaymentEvent> = {}): PaymentEvent {
    return {
      id: this.id(),
      timestamp: '',
      amount: Math.max(50, Math.round(amount)),
      currency: 'USD',
      customer: { id: c.id, email: c.email, ...(c.phone ? { phone: c.phone } : {}), created_at: new Date(c.createdTs).toISOString() },
      card: { bin: c.card.bin, last4: c.card.last4, fingerprint: c.card.fingerprint },
      ip: c.ip,
      ip_geo: { country: where.country, lat: where.lat, lon: where.lon, city: where.city },
      device_id: this.rng.pick(c.devices),
      merchant: this.rng.pick(MERCHANTS),
      ...extra,
    };
  }

  private everyday(): LiveTransaction {
    const c = this.rng.pick(this.customers);
    const amount = this.rng.chance(0.01) ? c.medianSpend * this.rng.int(6, 12) : this.rng.logNormal(c.medianSpend, 0.45);
    return { event: this.build(c, amount), auth_result: this.rng.chance(0.025) ? 'declined' : 'approved', pattern: 'legit' };
  }

  private attacker(country: string, disposable: boolean, ageMinutes: number): Customer {
    const now = Date.now();
    return {
      id: `cus_live_${this.rng.hex(6)}`,
      email: `${this.rng.hex(8)}@${disposable ? this.rng.pick(THROWAWAY) : this.rng.pick(SAFE_DOMAINS)}`,
      createdTs: now - ageMinutes * MIN,
      home: cityIn(this.rng, country),
      card: newCard(this.rng, this.rng.pick(['US', 'GB', 'DE'])),
      devices: [`dev_${this.rng.hex(10)}`],
      ip: ipIn(this.rng, country),
      medianSpend: 0,
      count: 0,
    };
  }

  private push(at: number, event: PaymentEvent, pattern: FraudPattern, auth: AuthResult = 'approved') {
    this.queue.push({ at, tx: { event, auth_result: auth, pattern } });
  }

  /** Queues the steps of one attack a few seconds apart. */
  private planAttack(now: number): void {
    const r = this.rng;
    const kind = r.pick(['card_testing', 'account_takeover_travel', 'stolen_card_cross_border', 'new_account_bust_out', 'velocity_bot', 'amount_spike'] as const);
    let at = now + r.int(2, 6) * 1000;
    const step = () => (at += r.int(3, 8) * 1000);
    switch (kind) {
      case 'card_testing': {
        const a = this.attacker(r.pick(['NG', 'RO', 'BR']), r.chance(0.5), r.int(5, 60));
        for (let k = r.int(4, 6); k > 0; k--) this.push(step(), this.build(a, r.int(50, 300)), kind, r.chance(0.85) ? 'declined' : 'approved');
        this.push(step(), this.build(a, r.int(15000, 60000)), kind);
        break;
      }
      case 'account_takeover_travel': {
        const c = r.pick(this.customers);
        this.queue.push({ at: step(), tx: { event: this.build(c, r.logNormal(c.medianSpend, 0.3)), auth_result: 'approved', pattern: 'legit' } });
        const far = r.pick(CITIES.filter((x) => Math.abs(x.lon - c.home.lon) > 60));
        this.push(step(), this.build(c, c.medianSpend * r.int(3, 8), far, { ip: ipIn(r, far.country), device_id: `dev_${r.hex(10)}` }), kind);
        break;
      }
      case 'stolen_card_cross_border': {
        const a = this.attacker(r.pick(['NG', 'RO', 'BR', 'IN']), r.chance(0.35), r.int(60, 3000));
        this.push(step(), this.build(a, r.int(20000, 120000)), kind);
        break;
      }
      case 'new_account_bust_out': {
        const country = Object.keys(HOME_WEIGHTS)[r.int(0, 3)]!;
        const a = this.attacker(country, r.chance(0.7), r.int(5, 300));
        a.card = newCard(r, country);
        this.push(step(), this.build(a, r.int(40000, 200000)), kind);
        break;
      }
      case 'velocity_bot': {
        const a = this.attacker('US', false, r.int(30, 300) * 24 * 60);
        for (let k = r.int(6, 8); k > 0; k--) this.push(step(), this.build(a, r.int(3000, 12000)), kind);
        break;
      }
      case 'amount_spike': {
        const c = r.pick(this.customers);
        this.push(step(), this.build(c, c.medianSpend * r.int(12, 30), c.home, { device_id: `dev_${r.hex(10)}` }), kind);
        break;
      }
    }
  }
}
