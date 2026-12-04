// Shapes returned by the API. Kept separate from the server code so the
// browser bundle does not pull in node modules.

export type Decision = 'approve' | 'review' | 'block';
export type DecidedBy = 'rules' | 'llm' | 'analyst';

export interface Reason {
  rule_id: string;
  score: number;
  reason: string;
}

export interface SecondOpinion {
  provider: string;
  suggested: Decision | null;
  reason: string;
  masked_reason: string;
  applied: boolean;
  note: string;
  latency_ms: number;
}

export interface Thresholds {
  review: number;
  block: number;
}

export interface DecisionRow {
  id: string;
  ts: number;
  received_at: number;
  amount: number;
  currency: string;
  customer_id: string;
  email: string;
  score: number;
  rule_decision: Decision;
  decision: Decision;
  decided_by: DecidedBy;
  reasons: Reason[];
  second_opinion: SecondOpinion | null;
  latency_ms: number;
  source: string;
  label: string | null;
}

export interface CaseRow {
  id: number;
  status: 'open' | 'approved' | 'blocked';
  resolved_by: 'llm' | 'analyst' | null;
  note: string | null;
  created_at: number;
  resolved_at: number | null;
  decision: DecisionRow;
}

export interface RuleInfo {
  id: string;
  type: string;
  name: string;
  description: string;
  enabled: boolean;
  score: number;
  params: Record<string, unknown>;
  hits_24h: number;
  hit_rate_24h: number;
}

export interface Stats {
  window_hours: number;
  total: number;
  decisions: Record<Decision, number>;
  decided_by: Record<DecidedBy, number>;
  open_cases: number;
  rules_latency_ms: { p50: number; p95: number; p99: number };
  reviewer: string | null;
}

export interface ScoreResponse {
  id: string;
  decision: Decision;
  score: number;
  reasons: Reason[];
  rule_decision: Decision;
  decided_by: DecidedBy;
  thresholds: Thresholds;
  second_opinion: SecondOpinion | null;
  case_id: number | null;
  latency_ms: number;
  rules_latency_ms: number;
  duplicate: boolean;
}

export interface Confusion {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number | null;
  recall: number | null;
  flaggedRate: number;
}

export interface SimulationReport {
  events: number;
  fraud: number;
  fraudRate: number;
  thresholds: Thresholds;
  decisions: Record<Decision, number>;
  flagged: Confusion;
  blocked: Confusion;
  rules: { ruleId: string; name: string; hits: number; truePositives: number; hitRate: number; precision: number | null; recall: number | null }[];
  byPattern: { pattern: string; total: number; flagged: number; recall: number }[];
  curve: (Confusion & { threshold: number })[];
  points: [number, 0 | 1][];
  avgLatencyMs: number;
}
