import type { Decision } from '../engine/types.js';
import type { Reviewer, ReviewCase, Verdict } from './types.js';

export interface OpenAICompatibleOptions {
  baseUrl: string;
  apiKey?: string;
  model: string;
  fetch?: typeof fetch;
}

export const SYSTEM_PROMPT = `You review card payments that a rules engine flagged for manual review.
Personal data is replaced by tokens like [EMAIL_1a2b3c], [CARD_..], [PHONE_..], [IP_..]. Equal tokens mean equal values. Never guess the values.
Decide one of: "approve", "block", or "review" (leave for a human).
Only choose approve or block when the signals clearly support it. Prefer "review" when unsure.
Reply with JSON only: {"decision": "...", "reason": "one or two sentences citing the signals"}.`;

const DECISIONS: readonly Decision[] = ['approve', 'review', 'block'];

/** Parses the model reply. Anything malformed becomes an error, never a silent decision. */
export function parseVerdict(content: string): Verdict {
  const json = content.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('Reviewer reply was not JSON');
  }
  const { decision, reason } = (data ?? {}) as { decision?: unknown; reason?: unknown };
  if (typeof decision !== 'string' || !DECISIONS.includes(decision as Decision)) {
    throw new Error(`Reviewer returned an unknown decision: ${JSON.stringify(decision)}`);
  }
  if (typeof reason !== 'string') throw new Error('Reviewer reply had no reason');
  return { decision: decision as Decision, reason: reason.slice(0, 600) };
}

/** Any chat completions API that speaks the OpenAI format (OpenAI, Azure OpenAI, OpenRouter, Ollama, vLLM). */
export class OpenAICompatibleReviewer implements Reviewer {
  readonly name: string;
  private readonly http: typeof fetch;

  constructor(private readonly options: OpenAICompatibleOptions) {
    this.name = `openai-compatible:${options.model}`;
    this.http = options.fetch ?? fetch;
  }

  async review(maskedCase: ReviewCase): Promise<Verdict> {
    const res = await this.http(`${this.options.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(this.options.apiKey ? { authorization: `Bearer ${this.options.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.options.model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(maskedCase) },
        ],
      }),
    });
    if (!res.ok) throw new Error(`LLM API returned HTTP ${res.status}`);
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new Error('LLM API reply had no message content');
    return parseVerdict(content);
  }
}
