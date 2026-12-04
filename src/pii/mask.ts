import { createHmac, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { luhnValid } from './luhn.js';

export type PiiKind = 'EMAIL' | 'CARD' | 'PHONE' | 'IP';

const TOKEN = /\[(EMAIL|CARD|PHONE|IP)_[0-9a-f]{6,16}\]/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// 13 to 19 digits, optionally grouped by spaces or dashes. Luhn decides.
const CARD = /(?<![\w-])\d(?:[ -]?\d){12,18}(?![\w-])/g;
const IPV4 = /(?<![\w.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?![\w.])/g;
// Loose candidate, then node:net decides, so "10:30:00" is left alone.
const IPV6 = /(?<![\w:])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?![\w:])/g;
// International (+...) or North American style (555) 123-4567 / 555-123-4567.
// Plain digit runs and ISO dates do not match.
const PHONE = /(?<![\w+])(?:\+\d[\d ().-]{6,18}\d|\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4})(?!\w)/g;

function normalize(kind: PiiKind, value: string): string {
  switch (kind) {
    case 'EMAIL':
      return value.trim().toLowerCase();
    case 'CARD':
      return value.replace(/\D/g, '');
    case 'PHONE':
      return value.replace(/[^\d+]/g, '');
    case 'IP':
      return value.trim().toLowerCase();
  }
}

/**
 * Holds the token <-> value mapping for one review. Tokens are an HMAC of
 * the normalized value, so the same email always becomes the same token
 * (across cases too, with the same secret) and the model can still tell
 * "same card as before" without seeing the card.
 */
export class PiiVault {
  private readonly values = new Map<string, string>();
  private readonly secret: string;

  constructor(secret?: string) {
    this.secret = secret ?? randomBytes(16).toString('hex');
  }

  tokenFor(kind: PiiKind, value: string): string {
    const norm = normalize(kind, value);
    const digest = createHmac('sha256', this.secret).update(`${kind}:${norm}`).digest('hex');
    for (let len = 6; len <= 16; len += 2) {
      const token = `[${kind}_${digest.slice(0, len)}]`;
      const existing = this.values.get(token);
      if (existing === undefined) {
        this.values.set(token, value);
        return token;
      }
      if (normalize(kind, existing) === norm) return token;
      // Truncated digest collided with a different value: use a longer one.
    }
    throw new Error('Could not create a unique token');
  }

  /** Puts the original values back into text that contains tokens. */
  unmask(text: string): string {
    return text.replace(TOKEN, (token) => this.values.get(token) ?? token);
  }

  unmaskDeep<T>(value: T): T {
    return walk(value, (s) => this.unmask(s)) as T;
  }

  get size(): number {
    return this.values.size;
  }
}

/** Replaces emails, Luhn-valid card numbers, IPs and phone numbers in free text. */
export function maskText(text: string, vault: PiiVault): string {
  return text
    .replace(EMAIL, (m) => vault.tokenFor('EMAIL', m))
    .replace(CARD, (m) => (luhnValid(m.replace(/\D/g, '')) ? vault.tokenFor('CARD', m) : m))
    .replace(IPV4, (m) => vault.tokenFor('IP', m))
    .replace(IPV6, (m) => (isIP(m) === 6 ? vault.tokenFor('IP', m) : m))
    .replace(PHONE, (m) => {
      const digits = m.replace(/\D/g, '').length;
      return digits >= 10 && digits <= 15 ? vault.tokenFor('PHONE', m) : m;
    });
}

// Fields that hold one value of a known kind are tokenized whole, even if
// the value would not match the free text pattern (a short phone, say).
const FIELD_KINDS: Record<string, PiiKind> = { email: 'EMAIL', phone: 'PHONE', ip: 'IP', card_number: 'CARD', card_ref: 'CARD', pan: 'CARD' };
// Fields that never contain PII and must reach the model intact.
const SAFE_FIELDS = new Set(['timestamp', 'created_at', 'currency', 'country', 'ip_country', 'card_country', 'decision', 'rule_id']);

function walk(value: unknown, onString: (s: string, key: string | undefined) => string, key?: string): unknown {
  if (typeof value === 'string') return onString(value, key);
  if (Array.isArray(value)) return value.map((v) => walk(v, onString, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, onString, k)]));
  }
  return value;
}

/** Masks every string in an object. Returns a copy; the input is not changed. */
export function maskDeep<T>(value: T, vault: PiiVault): T {
  return walk(value, (s, key) => {
    if (key && SAFE_FIELDS.has(key)) return s;
    const kind = key ? FIELD_KINDS[key] : undefined;
    return kind ? vault.tokenFor(kind, s) : maskText(s, vault);
  }) as T;
}

/** True if text still contains something that looks like PII. Used as a last check before sending. */
export function containsPii(text: string): boolean {
  const vault = new PiiVault('probe');
  return maskText(text, vault) !== text;
}
