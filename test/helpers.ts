import { normalizeEvent } from '../src/engine/history.js';
import type { NormalizedEvent, PaymentEvent } from '../src/engine/types.js';

export const T0 = Date.parse('2026-06-01T12:00:00Z');
export const MIN = 60_000;
export const DAY = 24 * 60 * MIN;

let n = 0;

type Overrides = Partial<Omit<PaymentEvent, 'customer' | 'card'>> & {
  at?: number;
  customer?: Partial<PaymentEvent['customer']>;
  card?: Partial<PaymentEvent['card']>;
};

/** A clean, low risk payment. Override what a test needs. */
export function payment(o: Overrides = {}): PaymentEvent {
  const { at, customer, card, ...rest } = o;
  return {
    id: `t_${++n}`,
    timestamp: new Date(at ?? T0).toISOString(),
    amount: 2500,
    currency: 'USD',
    customer: { id: 'cus_1', email: 'ana.silva@example.com', created_at: new Date(T0 - 400 * DAY).toISOString(), ...customer },
    card: { bin: '424242', last4: '4242', country: 'US', ...card },
    ip: '198.51.100.7',
    ip_geo: { country: 'US', lat: 40.71, lon: -74.0, city: 'New York' },
    device_id: 'dev_1',
    ...rest,
  };
}

export const event = (o: Overrides = {}): NormalizedEvent => normalizeEvent(payment(o));
