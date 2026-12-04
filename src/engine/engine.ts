import { createRule, type RuleConfig } from './rules.js';
import type { Decision, History, NormalizedEvent, Rule, RuleHit, ScoreResult, Thresholds } from './types.js';

export function decide(score: number, t: Thresholds): Decision {
  if (score >= t.block) return 'block';
  if (score >= t.review) return 'review';
  return 'approve';
}

/** Accepts typed configs (from JSON) and hand written Rule objects side by side. */
export function buildRules(input: (RuleConfig | Rule)[]): Rule[] {
  return input.filter((r) => !('type' in r) || r.enabled !== false).map((r) => ('evaluate' in r ? r : createRule(r)));
}

/**
 * Runs every rule against an event and sums the contributions (capped at
 * 100). Rules see history before this event, so call history.record()
 * afterwards. A rule that throws is reported, not fatal: one bad rule
 * should not take scoring down.
 */
export class RiskEngine {
  constructor(
    private rules: Rule[],
    public thresholds: Thresholds,
    private readonly onRuleError: (rule: Rule, err: unknown) => void = () => undefined,
  ) {}

  setRules(rules: Rule[]): void {
    this.rules = rules;
  }

  listRules(): readonly Rule[] {
    return this.rules;
  }

  score(event: NormalizedEvent, history: History): ScoreResult {
    const started = performance.now();
    const hits: RuleHit[] = [];
    for (const rule of this.rules) {
      try {
        const h = rule.evaluate({ event, history });
        if (h && h.score > 0) hits.push(h);
      } catch (err) {
        this.onRuleError(rule, err);
      }
    }
    hits.sort((a, b) => b.score - a.score);
    const score = Math.min(100, hits.reduce((s, h) => s + h.score, 0));
    return { score, decision: decide(score, this.thresholds), hits, latencyMs: performance.now() - started };
  }
}
