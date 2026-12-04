import { buildRules, RiskEngine } from '../engine/engine.js';
import { MemoryHistory, normalizeEvent } from '../engine/history.js';
import type { RuleConfig } from '../engine/rules.js';
import type { Decision, Rule, Thresholds } from '../engine/types.js';
import type { FraudPattern, LabeledTransaction } from './generator.js';

export interface Confusion {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  /** null when nothing was flagged. */
  precision: number | null;
  recall: number | null;
  flaggedRate: number;
}

export interface RuleMetrics {
  ruleId: string;
  name: string;
  hits: number;
  truePositives: number;
  hitRate: number;
  precision: number | null;
  recall: number | null;
}

export interface CurvePoint extends Confusion {
  threshold: number;
}

export interface SimulationReport {
  events: number;
  fraud: number;
  fraudRate: number;
  thresholds: Thresholds;
  decisions: Record<Decision, number>;
  /** Flagged means score >= review threshold (review or block). */
  flagged: Confusion;
  blocked: Confusion;
  rules: RuleMetrics[];
  byPattern: { pattern: FraudPattern; total: number; flagged: number; recall: number }[];
  /** Precision and recall if the review threshold were each value 1..100. */
  curve: CurvePoint[];
  /** [score, fraud ? 1 : 0] per event, so a UI can recompute any threshold. */
  points: [number, 0 | 1][];
  avgLatencyMs: number;
}

const ratio = (a: number, b: number) => (b === 0 ? null : a / b);

/** Precision and recall when every event with score >= threshold is flagged. */
export function confusionAt(points: readonly (readonly [number, number])[], threshold: number): Confusion {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const [score, fraud] of points) {
    const flagged = score >= threshold;
    if (flagged && fraud) tp++;
    else if (flagged) fp++;
    else if (fraud) fn++;
    else tn++;
  }
  return { tp, fp, fn, tn, precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn), flaggedRate: points.length ? (tp + fp) / points.length : 0 };
}

/**
 * Replays a labeled dataset through the engine in time order, the way live
 * traffic would arrive, and measures each rule and the thresholds. The
 * processor's answer is fed back after each payment so the card testing
 * rule sees declines.
 */
export function simulate(
  dataset: readonly LabeledTransaction[],
  config: { rules: (RuleConfig | Rule)[]; thresholds: Thresholds },
): SimulationReport {
  const rules = buildRules(config.rules);
  const engine = new RiskEngine(rules, config.thresholds);
  const history = new MemoryHistory();
  const ruleHits = new Map<string, { hits: number; tp: number }>(rules.map((r) => [r.id, { hits: 0, tp: 0 }]));
  const decisions: Record<Decision, number> = { approve: 0, review: 0, block: 0 };
  const patterns = new Map<FraudPattern, { total: number; flagged: number }>();
  const points: [number, 0 | 1][] = [];
  let latency = 0;
  let fraud = 0;

  for (const tx of dataset) {
    const event = normalizeEvent(tx.event);
    const result = engine.score(event, history);
    history.record(event, tx.auth_result);
    latency += result.latencyMs;
    decisions[result.decision]++;
    const isFraud = tx.label.fraud;
    if (isFraud) fraud++;
    points.push([result.score, isFraud ? 1 : 0]);
    for (const h of result.hits) {
      const m = ruleHits.get(h.ruleId)!;
      m.hits++;
      if (isFraud) m.tp++;
    }
    if (isFraud && tx.label.pattern !== 'legit') {
      const p = patterns.get(tx.label.pattern) ?? { total: 0, flagged: 0 };
      p.total++;
      if (result.decision !== 'approve') p.flagged++;
      patterns.set(tx.label.pattern, p);
    }
  }

  const n = dataset.length;
  return {
    events: n,
    fraud,
    fraudRate: n ? fraud / n : 0,
    thresholds: config.thresholds,
    decisions,
    flagged: confusionAt(points, config.thresholds.review),
    blocked: confusionAt(points, config.thresholds.block),
    rules: rules.map((r) => {
      const m = ruleHits.get(r.id)!;
      return {
        ruleId: r.id,
        name: r.name,
        hits: m.hits,
        truePositives: m.tp,
        hitRate: n ? m.hits / n : 0,
        precision: ratio(m.tp, m.hits),
        recall: ratio(m.tp, fraud),
      };
    }),
    byPattern: [...patterns.entries()]
      .map(([pattern, p]) => ({ pattern, ...p, recall: p.flagged / p.total }))
      .sort((a, b) => a.pattern.localeCompare(b.pattern)),
    curve: Array.from({ length: 100 }, (_, i) => ({ threshold: i + 1, ...confusionAt(points, i + 1) })),
    points,
    avgLatencyMs: n ? latency / n : 0,
  };
}
