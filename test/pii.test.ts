import { describe, expect, it } from 'vitest';
import { luhnValid, withCheckDigit } from '../src/pii/luhn.js';
import { containsPii, maskDeep, maskText, PiiVault } from '../src/pii/mask.js';

describe('luhn', () => {
  it('accepts valid test numbers and rejects one digit off', () => {
    expect(luhnValid('4242424242424242')).toBe(true);
    expect(luhnValid('5555555555554444')).toBe(true);
    expect(luhnValid('4242424242424241')).toBe(false);
    expect(luhnValid('')).toBe(false);
  });
  it('computes a check digit', () => {
    expect(withCheckDigit('424242424242424')).toBe('4242424242424242');
    expect(luhnValid(withCheckDigit('41111111111111'))).toBe(true);
  });
});

describe('maskText', () => {
  it('replaces emails, Luhn-valid cards, phones and IPs with tokens', () => {
    const v = new PiiVault('s');
    const out = maskText('Mail ana@example.com, card 4242 4242 4242 4242, call +1 202 555 0143, from 203.0.113.9 and 2001:db8::1', v);
    expect(out).toMatch(/^Mail \[EMAIL_[0-9a-f]{6}\], card \[CARD_[0-9a-f]{6}\], call \[PHONE_[0-9a-f]{6}\], from \[IP_[0-9a-f]{6}\] and \[IP_[0-9a-f]{6}\]$/);
  });

  it('leaves order numbers, failed Luhn digits, dates and times alone', () => {
    const v = new PiiVault('s');
    const text = 'Order 4242424242424241 on 2026-06-01 at 10:30:00, qty 3, ref 123456';
    expect(maskText(text, v)).toBe(text);
    expect(v.size).toBe(0);
  });

  it('gives the same value the same token, even formatted differently', () => {
    const v = new PiiVault('s');
    const a = maskText('ANA@Example.com', v);
    const b = maskText('ana@example.com', v);
    const c = maskText('4242-4242-4242-4242', v);
    const d = maskText('4242424242424242', v);
    expect(a).toBe(b);
    expect(c).toBe(d);
    // Same secret, new vault: still the same token, so patterns hold across cases.
    expect(maskText('ana@example.com', new PiiVault('s'))).toBe(a);
    expect(maskText('ana@example.com', new PiiVault('other'))).not.toBe(a);
  });

  it('unmasks back to the original text', () => {
    const v = new PiiVault();
    const text = 'Refund to bob.k@example.org, card 5555 5555 5555 4444, ip 198.51.100.4';
    const masked = maskText(text, v);
    expect(masked).not.toContain('example.org');
    expect(v.unmask(masked)).toBe(text);
    expect(v.unmask('[EMAIL_ffffff] is unknown')).toBe('[EMAIL_ffffff] is unknown');
  });
});

describe('maskDeep', () => {
  it('tokenizes known fields whole, scans free text and keeps safe fields', () => {
    const v = new PiiVault('s');
    const input = {
      customer: { email: 'ana@example.com', phone: '555 0143' },
      network: { ip: '203.0.113.9', ip_country: 'US' },
      card: { card_ref: '424242******4242' },
      payment: { description: 'Ship to my sister, she is on lea@example.net', timestamp: '2026-06-01T10:30:00.000Z' },
      risk: { score: 55 },
    };
    const out = maskDeep(input, v);
    expect(out.customer.email).toMatch(/^\[EMAIL_/);
    expect(out.customer.phone).toMatch(/^\[PHONE_/); // too short for the text pattern, masked by field name
    expect(out.network.ip).toMatch(/^\[IP_/);
    expect(out.network.ip_country).toBe('US');
    expect(out.card.card_ref).toMatch(/^\[CARD_/);
    expect(out.payment.description).toMatch(/she is on \[EMAIL_[0-9a-f]+\]$/);
    expect(out.payment.timestamp).toBe(input.payment.timestamp);
    expect(out.risk.score).toBe(55);
    expect(input.customer.email).toBe('ana@example.com'); // input untouched
    expect(v.unmaskDeep(out)).toEqual(input);
  });

  it('containsPii spots leftovers', () => {
    expect(containsPii('{"email":"[EMAIL_abcdef]"}')).toBe(false);
    expect(containsPii('{"note":"write to x@example.com"}')).toBe(true);
  });
});
