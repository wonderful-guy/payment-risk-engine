import type { Decision } from '../engine/types.js';
import { containsPii, maskDeep, PiiVault } from '../pii/mask.js';
import type { Reviewer, ReviewCase, SecondOpinion, Verdict } from './types.js';

const MIN_REASON_LENGTH = 10;

/**
 * The policy for model input, in one place: only cases the rules put in
 * review are eligible, the model may move them to approve or block, and
 * only with a reason. Anything else leaves the rule decision as it was.
 */
export function applyVerdict(
  ruleDecision: Decision,
  verdict: Verdict | null,
): { decision: Decision; applied: boolean; note: string } {
  if (ruleDecision !== 'review') return { decision: ruleDecision, applied: false, note: 'Only review cases get a second opinion' };
  if (!verdict) return { decision: 'review', applied: false, note: 'No verdict, left for an analyst' };
  if (verdict.decision === 'review') return { decision: 'review', applied: false, note: 'Reviewer was not sure, left for an analyst' };
  if (verdict.reason.trim().length < MIN_REASON_LENGTH) {
    return { decision: 'review', applied: false, note: `Ignored a ${verdict.decision} verdict without a reason` };
  }
  return { decision: verdict.decision, applied: true, note: `Moved from review to ${verdict.decision}: the reviewer gave a reason` };
}

export interface SecondOpinionOptions {
  /** HMAC secret for stable tokens. A random one per process if omitted. */
  maskSecret?: string;
  timeoutMs?: number;
  /** When false, verdicts are recorded as suggestions and never change the decision. */
  apply?: boolean;
}

/** Masks the case, asks the reviewer, unmasks the answer and applies the policy. Never throws. */
export async function getSecondOpinion(
  reviewer: Reviewer,
  rawCase: ReviewCase,
  options: SecondOpinionOptions = {},
): Promise<{ decision: Decision; opinion: SecondOpinion }> {
  const started = performance.now();
  const vault = new PiiVault(options.maskSecret);
  const masked = maskDeep(rawCase, vault);
  const ruleDecision = rawCase.risk.rule_decision;

  const fail = (note: string) => ({
    decision: ruleDecision,
    opinion: {
      provider: reviewer.name,
      suggested: null,
      reason: '',
      masked_reason: '',
      applied: false,
      note,
      latency_ms: Math.round(performance.now() - started),
      masked_case: masked,
    } satisfies SecondOpinion,
  });

  // Belt and braces: refuse to send if anything slipped through masking.
  if (containsPii(JSON.stringify(masked))) return fail('Not sent: the masked case still looked like it contained PII');

  let verdict: Verdict;
  try {
    const timeout = options.timeoutMs ?? 10_000;
    verdict = await Promise.race([
      reviewer.review(masked),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`timed out after ${timeout} ms`)), timeout).unref()),
    ]);
  } catch (err) {
    return fail(`Reviewer failed: ${(err as Error).message}`);
  }

  const outcome = applyVerdict(ruleDecision, verdict);
  const apply = options.apply ?? true;
  return {
    decision: apply ? outcome.decision : ruleDecision,
    opinion: {
      provider: reviewer.name,
      suggested: verdict.decision,
      reason: vault.unmask(verdict.reason),
      masked_reason: verdict.reason,
      applied: apply && outcome.applied,
      note: apply ? outcome.note : `Suggestion only (LLM_APPLY=false): ${outcome.note}`,
      latency_ms: Math.round(performance.now() - started),
      masked_case: masked,
    },
  };
}
