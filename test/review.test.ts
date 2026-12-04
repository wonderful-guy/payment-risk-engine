import { describe, expect, it, vi } from 'vitest';
import { MockReviewer } from '../src/review/mock.js';
import { OpenAICompatibleReviewer, parseVerdict } from '../src/review/openai.js';
import { applyVerdict, getSecondOpinion } from '../src/review/second-opinion.js';
import type { Reviewer, ReviewCase, Verdict } from '../src/review/types.js';

function reviewCase(over: Partial<ReviewCase['risk']> = {}, customer: Partial<ReviewCase['customer']> = {}): ReviewCase {
  return {
    payment: { amount: '$1,899.00', amount_minor: 189900, currency: 'USD', description: 'Call me on +1 202 555 0143', timestamp: '2026-06-01T10:30:00.000Z' },
    customer: { email: 'deal.hunter@mailinator.com', phone: '+1 202 555 0143', account_age_days: 0, past_payments: 0, average_amount_minor: 0, ...customer },
    card: { card_country: 'GB', card_ref: '431940******0007' },
    network: { ip: '203.0.113.77', ip_country: 'US', device_seen_before: false },
    risk: {
      score: 65,
      rule_decision: 'review',
      thresholds: { review: 40, block: 75 },
      signals: [
        { rule_id: 'disposable_email', score: 20, reason: 'Email uses the disposable domain mailinator.com' },
        { rule_id: 'bin_ip_country_mismatch', score: 20, reason: 'Card issued in GB, IP located in US' },
      ],
      ...over,
    },
  };
}

const fixed = (verdict: Verdict | (() => Promise<Verdict>)): Reviewer & { seen: ReviewCase[] } => {
  const seen: ReviewCase[] = [];
  return { name: 'fixed', seen, review: async (c) => (seen.push(c), typeof verdict === 'function' ? verdict() : verdict) };
};

describe('applyVerdict policy', () => {
  it('only moves review cases, and only with a reason', () => {
    expect(applyVerdict('approve', { decision: 'block', reason: 'Looks like fraud to me' })).toMatchObject({ decision: 'approve', applied: false });
    expect(applyVerdict('block', { decision: 'approve', reason: 'Looks fine to me honestly' })).toMatchObject({ decision: 'block', applied: false });
    expect(applyVerdict('review', { decision: 'block', reason: 'bad' })).toMatchObject({ decision: 'review', applied: false });
    expect(applyVerdict('review', { decision: 'review', reason: 'Not sure about this one' })).toMatchObject({ decision: 'review', applied: false });
    expect(applyVerdict('review', null)).toMatchObject({ decision: 'review', applied: false });
    expect(applyVerdict('review', { decision: 'approve', reason: 'Long time customer on a known device' })).toEqual({
      decision: 'approve',
      applied: true,
      note: 'Moved from review to approve: the reviewer gave a reason',
    });
  });
});

describe('getSecondOpinion', () => {
  it('sends only tokens and unmasks the reason for the analyst', async () => {
    // The reviewer answers using the token it was given, as a model would.
    const seen: ReviewCase[] = [];
    const r: Reviewer = { name: 'echo', review: async (c) => (seen.push(c), { decision: 'block', reason: `New account ${c.customer.email} on a throwaway domain` }) };
    const out = await getSecondOpinion(r, reviewCase(), { maskSecret: 'k' });
    const sent = JSON.stringify(seen[0]);
    for (const secret of ['deal.hunter', '202 555 0143', '203.0.113.77', '431940']) expect(sent).not.toContain(secret);
    expect(sent).toContain('"ip_country":"US"');
    expect(out.decision).toBe('block');
    expect(out.opinion.reason).toBe('New account deal.hunter@mailinator.com on a throwaway domain');
    expect(out.opinion.masked_reason).toMatch(/^New account \[EMAIL_[0-9a-f]{6}\] on/);
    expect(out.opinion.applied).toBe(true);
  });

  it('keeps the rule decision when the reviewer fails or is slow', async () => {
    const failing = fixed(() => Promise.reject(new Error('HTTP 500')));
    expect((await getSecondOpinion(failing, reviewCase())).opinion.note).toBe('Reviewer failed: HTTP 500');
    const slow = fixed(() => new Promise((res) => setTimeout(() => res({ decision: 'block', reason: 'far too late now' }), 200)));
    const out = await getSecondOpinion(slow, reviewCase(), { timeoutMs: 20 });
    expect(out.decision).toBe('review');
    expect(out.opinion.note).toBe('Reviewer failed: timed out after 20 ms');
  });

  it('records but does not apply verdicts when apply is false', async () => {
    const out = await getSecondOpinion(fixed({ decision: 'block', reason: 'Clear bust-out pattern here' }), reviewCase(), { apply: false });
    expect(out.decision).toBe('review');
    expect(out.opinion).toMatchObject({ suggested: 'block', applied: false });
    expect(out.opinion.note).toMatch(/^Suggestion only/);
  });
});

describe('MockReviewer', () => {
  const mock = new MockReviewer();
  it('blocks a new throwaway account and leaves mixed signals for an analyst', async () => {
    expect((await mock.review(reviewCase())).decision).toBe('block');
    expect((await mock.review(reviewCase({}, { account_age_days: 300, past_payments: 2 }))).decision).toBe('review');
  });
  it('approves soft signals from a known returning customer', async () => {
    const c = reviewCase({ signals: [{ rule_id: 'bin_ip_country_mismatch', score: 20, reason: 'x' }] }, { account_age_days: 300, past_payments: 12 });
    c.network.device_seen_before = true;
    expect((await mock.review(c)).decision).toBe('approve');
  });
});

describe('OpenAI compatible reviewer', () => {
  it('parses strict JSON, fenced JSON and rejects anything else', () => {
    expect(parseVerdict('{"decision":"approve","reason":"Known customer"}')).toEqual({ decision: 'approve', reason: 'Known customer' });
    expect(parseVerdict('```json\n{"decision":"block","reason":"x"}\n```').decision).toBe('block');
    expect(() => parseVerdict('Sure! I think block.')).toThrow('not JSON');
    expect(() => parseVerdict('{"decision":"refund","reason":"x"}')).toThrow('unknown decision');
    expect(() => parseVerdict('{"decision":"block"}')).toThrow('no reason');
  });

  it('posts the masked case to /chat/completions with JSON mode', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '{"decision":"block","reason":"Throwaway email on a new account"}' } }] }), {
        status: 200,
      }),
    );
    const reviewer = new OpenAICompatibleReviewer({ baseUrl: 'http://llm.test/v1/', model: 'small-model', apiKey: 'test-key', fetch: fetchMock as typeof fetch });
    const out = await getSecondOpinion(reviewer, reviewCase(), { maskSecret: 'k' });
    expect(out.decision).toBe('block');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://llm.test/v1/chat/completions');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-key');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: 'small-model', temperature: 0, response_format: { type: 'json_object' } });
    expect(body.messages[1].content).not.toContain('deal.hunter');
    expect(body.messages[1].content).toContain('[EMAIL_');
  });

  it('turns HTTP errors into a failed opinion, not a decision', async () => {
    const reviewer = new OpenAICompatibleReviewer({ baseUrl: 'http://llm.test', model: 'm', fetch: (async () => new Response('no', { status: 429 })) as typeof fetch });
    const out = await getSecondOpinion(reviewer, reviewCase());
    expect(out.decision).toBe('review');
    expect(out.opinion.note).toBe('Reviewer failed: LLM API returned HTTP 429');
  });
});
