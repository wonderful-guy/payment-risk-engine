import type { AuthResult, PaymentEvent } from '../engine/types.js';
import { withCheckDigit } from '../pii/luhn.js';
import { BINS_BY_COUNTRY, CITIES, HOME_WEIGHTS, IP_PREFIX, type City } from './places.js';
import { Prng } from './prng.js';

export type FraudPattern =
  | 'card_testing'
  | 'account_takeover_travel'
  | 'stolen_card_cross_border'
  | 'new_account_bust_out'
  | 'velocity_bot'
  | 'amount_spike';

export interface LabeledTransaction {
  event: PaymentEvent;
  /** What the card processor answered. Feeds the card testing rule. */
  auth_result: AuthResult;
  label: { fraud: boolean; pattern: FraudPattern | 'legit' };
}

export interface GenerateOptions {
  seed?: number;
  /** Total transactions, roughly (fraud campaigns come in whole bursts). */
  size?: number;
  /** Start of the simulated period. */
  start?: string;
  days?: number;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const FIRST = ['ana', 'ben', 'chloe', 'dmitri', 'elena', 'farah', 'gus', 'hana', 'ivan', 'jade', 'kofi', 'lena', 'marco', 'nina', 'omar', 'priya', 'quinn', 'rosa', 'sven', 'tara', 'uma', 'vik', 'wren', 'yusuf', 'zoe'];
const LAST = ['adler', 'brooks', 'costa', 'dube', 'ernst', 'fujita', 'garcia', 'hale', 'ito', 'jensen', 'khan', 'lopez', 'meyer', 'novak', 'okoro', 'park', 'reyes', 'silva', 'tanaka', 'vance', 'weber', 'young'];
// RFC 2606 reserved domains: they cannot belong to a real person.
export const SAFE_DOMAINS = ['example.com', 'example.net', 'example.org', 'mail.example.com'];
export const THROWAWAY = ['yopmail.com', 'mailinator.com', 'guerrillamail.com', 'sharklasers.com', 'trashmail.com'];
export const MERCHANTS = ['Northwind Outfitters', 'Lumen Audio', 'Parcel & Pine', 'Brightside Books', 'Copperleaf Coffee', 'Kitebird Games'];

export interface Customer {
  id: string;
  email: string;
  phone?: string;
  createdTs: number;
  home: City;
  card: { bin: string; last4: string; fingerprint: string; pan: string };
  devices: string[];
  ip: string;
  medianSpend: number;
  count: number;
}

export function weighted(rng: Prng, weights: Record<string, number>): string {
  const entries = Object.entries(weights);
  let r = rng.next() * entries.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of entries) if ((r -= w) < 0) return k;
  return entries[0]![0];
}

export function cityIn(rng: Prng, country: string): City {
  return rng.pick(CITIES.filter((c) => c.country === country));
}

export function ipIn(rng: Prng, country: string): string {
  return `${rng.pick(IP_PREFIX[country]!)}.${rng.int(0, 255)}.${rng.int(0, 255)}.${rng.int(1, 254)}`;
}

export function newCard(rng: Prng, country: string) {
  const bin = rng.pick(BINS_BY_COUNTRY[country]!);
  let body = bin;
  while (body.length < 15) body += String(rng.int(0, 9));
  const pan = withCheckDigit(body);
  return { bin, last4: pan.slice(-4), fingerprint: `card_${rng.hex(12)}`, pan };
}

function phoneFor(rng: Prng, country: string): string | undefined {
  // Fictional ranges: 555-01xx in North America, 07700 900xxx in the UK.
  if (country === 'US' || country === 'CA') return `+1 555 01${String(rng.int(0, 99)).padStart(2, '0')}`;
  if (country === 'GB') return `+44 7700 900${String(rng.int(0, 999)).padStart(3, '0')}`;
  return undefined;
}

function note(rng: Prng, c: Customer): string {
  const templates = [
    () => `Gift, please call ${c.phone ?? '+1 555 0100'} on arrival`,
    () => `Send the receipt to ${c.email} as well`,
    () => `Leave with the front desk. Backup card ${c.card.pan.replace(/(\d{4})(?=\d)/g, '$1 ')} if this fails`,
    () => 'Please gift wrap',
  ];
  return rng.pick(templates)();
}

/** The customers generateDataset uses for the same options, for live traffic that continues the story. */
export function datasetCustomers(options: GenerateOptions = {}): Customer[] {
  const size = options.size ?? 5000;
  const days = options.days ?? 14;
  const start = Date.parse(options.start ?? '2026-11-01T00:00:00Z');
  return makeCustomers(new Prng(options.seed ?? 42), Math.max(50, Math.round(size / 7)), start, days);
}

/** Synthetic customers with a home city, card, devices, IP and typical basket size. */
export function makeCustomers(rng: Prng, count: number, start: number, days: number): Customer[] {
  const customers: Customer[] = [];
  for (let i = 0; i < count; i++) {
    const country = weighted(rng, HOME_WEIGHTS);
    const first = rng.pick(FIRST);
    const last = rng.pick(LAST);
    const isNew = rng.chance(0.06);
    const phone = rng.chance(0.6) ? phoneFor(rng, country) : undefined;
    customers.push({
      id: `cus_${String(i + 1).padStart(4, '0')}`,
      email: `${first}.${last}${rng.int(1, 99)}@${rng.pick(SAFE_DOMAINS)}`,
      ...(phone ? { phone } : {}),
      createdTs: isNew ? start + rng.int(0, days - 1) * DAY : start - rng.int(30, 900) * DAY,
      home: cityIn(rng, country),
      card: newCard(rng, country),
      devices: Array.from({ length: rng.int(1, 2) }, () => `dev_${rng.hex(10)}`),
      ip: ipIn(rng, country),
      medianSpend: rng.logNormal(4500, 0.6),
      count: 0,
    });
  }
  return customers;
}

/** Diurnal shape: fewer payments at night (in UTC, close enough for a demo). */
function timeOfDay(rng: Prng, dayStart: number): number {
  for (;;) {
    const t = rng.next();
    const hour = t * 24;
    const weight = 0.25 + 0.75 * Math.max(0, Math.sin(((hour - 6) / 24) * 2 * Math.PI));
    if (rng.next() < weight) return dayStart + Math.floor(t * DAY);
  }
}

/**
 * Generates a labeled synthetic dataset: everyday purchases from a few
 * hundred customers (including honest travelers, big one-off purchases and
 * ordinary declines, so rules have false positives to deal with) plus
 * injected fraud campaigns. Same seed, same dataset.
 */
export function generateDataset(options: GenerateOptions = {}): LabeledTransaction[] {
  const seed = options.seed ?? 42;
  const size = options.size ?? 5000;
  const days = options.days ?? 14;
  const start = Date.parse(options.start ?? '2026-11-01T00:00:00Z');
  const end = start + days * DAY;
  const rng = new Prng(seed);
  const out: LabeledTransaction[] = [];
  let seq = 0;
  const nextId = () => `txn_${String(++seq).padStart(5, '0')}`;

  const event = (c: Customer, ts: number, amount: number, where: City, extra: Partial<PaymentEvent> = {}): PaymentEvent => ({
    id: nextId(),
    timestamp: new Date(ts).toISOString(),
    amount: Math.max(50, Math.round(amount)),
    currency: 'USD',
    customer: { id: c.id, email: c.email, ...(c.phone ? { phone: c.phone } : {}), created_at: new Date(c.createdTs).toISOString() },
    card: { bin: c.card.bin, last4: c.card.last4, fingerprint: c.card.fingerprint },
    ip: c.ip,
    ip_geo: { country: where.country, lat: where.lat, lon: where.lon, city: where.city },
    device_id: c.devices[0]!,
    merchant: rng.pick(MERCHANTS),
    ...extra,
  });

  // --- Customers ---------------------------------------------------------
  const customers = makeCustomers(rng, Math.max(50, Math.round(size / 7)), start, days);

  // --- Fraud campaigns ---------------------------------------------------
  const fraud: LabeledTransaction[] = [];
  const addFraud = (e: PaymentEvent, pattern: FraudPattern, auth: AuthResult = 'approved') =>
    fraud.push({ event: e, auth_result: auth, label: { fraud: true, pattern } });
  const scale = size / 5000;
  const campaigns = (n: number) => Math.max(1, Math.round(n * scale));
  const attacker = (country: string, disposable: boolean, createdTs: number): Customer => {
    const id = `cus_x${rng.hex(6)}`;
    return {
      id,
      email: `${rng.hex(8)}@${disposable ? rng.pick(THROWAWAY) : rng.pick(SAFE_DOMAINS)}`,
      createdTs,
      home: cityIn(rng, country),
      card: newCard(rng, rng.pick(['US', 'GB', 'DE', 'FR'])),
      devices: [`dev_${rng.hex(10)}`],
      ip: ipIn(rng, country),
      medianSpend: 0,
      count: 0,
    };
  };
  const campaignStart = () => start + 2 * DAY + Math.floor(rng.next() * (days - 3) * DAY);

  // Card testing: tiny attempts, mostly declined, then a big purchase.
  for (let i = 0; i < campaigns(9); i++) {
    let t = campaignStart();
    const country = rng.pick(['NG', 'RO', 'BR', 'IN']);
    const a = attacker(country, rng.chance(0.5), t - rng.int(5, 120) * MIN);
    const where = a.home;
    const sameCard = rng.chance(0.5);
    for (let k = rng.int(4, 8); k > 0; k--) {
      if (!sameCard) a.card = newCard(rng, rng.pick(['US', 'GB', 'DE']));
      t += rng.int(1, 6) * MIN;
      addFraud(event(a, t, rng.int(50, 300), where), 'card_testing', rng.chance(0.8) ? 'declined' : 'approved');
    }
    for (let k = rng.int(1, 2); k > 0; k--) {
      t += rng.int(2, 10) * MIN;
      addFraud(event(a, t, rng.int(15000, 90000), where), 'card_testing');
    }
  }

  // Stolen card used from abroad by a fresh account.
  for (let i = 0; i < campaigns(28); i++) {
    const t = campaignStart();
    const country = rng.pick(['NG', 'RO', 'BR', 'IN']);
    const a = attacker(country, rng.chance(0.35), t - rng.int(1, 72) * HOUR);
    addFraud(event(a, t, rng.int(20000, 120000), a.home), 'stolen_card_cross_border', rng.chance(0.9) ? 'approved' : 'declined');
  }

  // Brand new accounts going straight for a big order.
  for (let i = 0; i < campaigns(18); i++) {
    const t = campaignStart();
    const country = weighted(rng, HOME_WEIGHTS);
    const a = attacker(country, rng.chance(0.65), t - rng.int(5, 600) * MIN);
    a.card = newCard(rng, country);
    addFraud(event(a, t, rng.int(40000, 200000), a.home), 'new_account_bust_out');
  }

  // A bot hammering one card.
  for (let i = 0; i < campaigns(6); i++) {
    let t = campaignStart();
    const country = weighted(rng, HOME_WEIGHTS);
    const a = attacker(country, false, t - rng.int(10, 200) * DAY);
    for (let k = rng.int(6, 10); k > 0; k--) {
      t += rng.int(1, 5) * MIN;
      a.ip = rng.chance(0.5) ? ipIn(rng, country) : a.ip;
      addFraud(event(a, t, rng.int(3000, 12000), a.home), 'velocity_bot');
    }
  }

  // --- Legitimate traffic ------------------------------------------------
  // Spread purchases over the period, with trips for some customers.
  const target = Math.max(0, size - fraud.length - campaigns(15) * 2);
  const legit: LabeledTransaction[] = [];
  const trips = new Map<string, { from: number; to: number; city: City }>();
  for (const c of customers) {
    if (rng.chance(0.07)) {
      const from = start + rng.int(1, days - 4) * DAY;
      const abroad = rng.pick(CITIES.filter((x) => x.country !== c.home.country && HOME_WEIGHTS[x.country]));
      trips.set(c.id, { from, to: from + rng.int(2, 4) * DAY, city: abroad });
    }
  }
  for (let i = 0; i < target; i++) {
    const c = rng.pick(customers);
    let ts = timeOfDay(rng, start + rng.int(0, days - 1) * DAY);
    if (ts < c.createdTs) ts = c.createdTs + rng.int(10, 600) * MIN;
    if (ts >= end) continue;
    const trip = trips.get(c.id);
    const away = trip && ts >= trip.from && ts < trip.to;
    const where = away ? trip.city : c.home;
    const big = rng.chance(0.012);
    const amount = big ? c.medianSpend * rng.int(6, 15) : rng.logNormal(c.medianSpend, 0.45);
    const e = event(c, ts, amount, where, {
      device_id: rng.pick(c.devices),
      ...(away ? { ip: ipIn(rng, where.country) } : {}),
      // A few order notes carry contact details, as real ones do. They are
      // what the masking step has to catch before an LLM sees the case.
      ...(rng.chance(0.03) ? { description: note(rng, c) } : {}),
    });
    legit.push({ event: e, auth_result: rng.chance(0.025) ? 'declined' : 'approved', label: { fraud: false, pattern: 'legit' } });
    c.count++;
  }

  // --- Account takeover, placed after real history -----------------------
  legit.sort((x, y) => x.event.timestamp.localeCompare(y.event.timestamp));
  const history = new Map<string, LabeledTransaction[]>();
  for (const tx of legit) {
    const list = history.get(tx.event.customer.id) ?? [];
    list.push(tx);
    history.set(tx.event.customer.id, list);
  }
  const established = customers.filter((c) => (history.get(c.id)?.length ?? 0) >= 8);
  for (let i = 0; i < campaigns(15) && established.length; i++) {
    // Impossible travel: a payment from another continent soon after a real one.
    const c = rng.pick(established);
    const past = history.get(c.id)!;
    const anchor = past[rng.int(5, past.length - 1)]!;
    const far = rng.pick(CITIES.filter((x) => Math.abs(x.lon - c.home.lon) > 60));
    const ts = Date.parse(anchor.event.timestamp) + rng.int(15, 120) * MIN;
    addFraud(
      event(c, ts, c.medianSpend * rng.int(3, 8), far, { ip: ipIn(rng, far.country), device_id: `dev_${rng.hex(10)}` }),
      'account_takeover_travel',
    );
  }
  for (let i = 0; i < campaigns(15) && established.length; i++) {
    // Amount spike: same country, new device, many times the usual basket.
    const c = rng.pick(established);
    const past = history.get(c.id)!;
    const anchor = past[rng.int(6, past.length - 1)]!;
    const ts = Date.parse(anchor.event.timestamp) + rng.int(1, 30) * HOUR;
    addFraud(event(c, ts, c.medianSpend * rng.int(12, 30), c.home, { device_id: `dev_${rng.hex(10)}` }), 'amount_spike');
  }

  out.push(...legit, ...fraud);
  out.sort((x, y) => x.event.timestamp.localeCompare(y.event.timestamp) || x.event.id.localeCompare(y.event.id));
  return out;
}
