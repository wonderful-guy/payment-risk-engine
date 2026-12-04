import type { PaymentEvent } from './types.js';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isDate = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

/**
 * Checks a POST /score body. Returns the typed event or a list of problems.
 * `timestamp` and `id` are optional and filled in by the caller.
 */
export function parsePaymentEvent(
  body: unknown,
  defaults: { id: () => string; now: () => Date },
): { ok: true; event: PaymentEvent } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!isObj(body)) return { ok: false, errors: ['body must be a JSON object'] };
  const { customer, card, ip_geo: geo } = body;

  if (body.id !== undefined && !isStr(body.id, 100)) errors.push('id must be a string up to 100 characters');
  if (body.timestamp !== undefined && !isDate(body.timestamp)) errors.push('timestamp must be an ISO 8601 date');
  if (typeof body.amount !== 'number' || !Number.isSafeInteger(body.amount) || body.amount <= 0) {
    errors.push('amount must be a positive integer in minor units');
  }
  if (typeof body.currency !== 'string' || !/^[A-Za-z]{3}$/.test(body.currency)) errors.push('currency must be a 3 letter code');
  if (!isStr(body.ip, 64)) errors.push('ip is required');

  if (!isObj(customer)) errors.push('customer is required');
  else {
    if (!isStr(customer.id, 100)) errors.push('customer.id is required');
    if (typeof customer.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) errors.push('customer.email must be an email');
    if (!isDate(customer.created_at)) errors.push('customer.created_at must be an ISO 8601 date');
    if (customer.phone !== undefined && !isStr(customer.phone, 40)) errors.push('customer.phone must be a string');
  }

  if (!isObj(card)) errors.push('card is required');
  else {
    if (typeof card.bin !== 'string' || !/^\d{6,8}$/.test(card.bin)) errors.push('card.bin must be 6 to 8 digits');
    if (typeof card.last4 !== 'string' || !/^\d{4}$/.test(card.last4)) errors.push('card.last4 must be 4 digits');
    if (card.fingerprint !== undefined && !isStr(card.fingerprint, 100)) errors.push('card.fingerprint must be a string');
    if (card.country !== undefined && (typeof card.country !== 'string' || !/^[A-Za-z]{2}$/.test(card.country))) {
      errors.push('card.country must be a 2 letter code');
    }
  }

  if (geo !== undefined) {
    if (!isObj(geo) || typeof geo.lat !== 'number' || typeof geo.lon !== 'number' || typeof geo.country !== 'string') {
      errors.push('ip_geo must be { country, lat, lon }');
    } else if (Math.abs(geo.lat) > 90 || Math.abs(geo.lon) > 180) errors.push('ip_geo lat/lon out of range');
  }
  if (body.device_id !== undefined && !isStr(body.device_id, 200)) errors.push('device_id must be a string');
  if (body.merchant !== undefined && !isStr(body.merchant, 200)) errors.push('merchant must be a string');
  if (body.description !== undefined && (typeof body.description !== 'string' || body.description.length > 1000)) {
    errors.push('description must be a string up to 1000 characters');
  }
  if (errors.length) return { ok: false, errors };

  const event = structuredClone(body) as unknown as PaymentEvent;
  event.id ??= defaults.id();
  event.timestamp ??= defaults.now().toISOString();
  return { ok: true, event };
}
