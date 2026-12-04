import type { DatabaseSync } from 'node:sqlite';
import { buildRules, RiskEngine } from '../engine/engine.js';
import { normalizeEvent } from '../engine/history.js';
import { validateThresholds, type RulesFile } from '../engine/config.js';
import type { RuleConfig } from '../engine/rules.js';
import type { AuthResult, Decision, PaymentEvent, RuleHit, Thresholds } from '../engine/types.js';
import { buildCase } from '../review/case.js';
import { getSecondOpinion } from '../review/second-opinion.js';
import type { Reviewer, SecondOpinion } from '../review/types.js';
import { generateDataset, type LabeledTransaction } from '../sim/generator.js';
import { simulate, type SimulationReport } from '../sim/simulate.js';
import { transaction } from './db.js';
import { SqliteHistory } from './sqlite-history.js';

export type DecidedBy = 'rules' | 'llm' | 'analyst';

export interface Reason {
  rule_id: string;
  score: number;
  reason: string;
}

export interface ScoreResponse {
  id: string;
  decision: Decision;
  score: number;
  reasons: Reason[];
  rule_decision: Decision;
  decided_by: DecidedBy;
  thresholds: Thresholds;
  second_opinion: Omit<SecondOpinion, 'masked_case'> | null;
  case_id: number | null;
  latency_ms: number;
  rules_latency_ms: number;
  /** True when this id was scored before and the stored result is returned. */
  duplicate: boolean;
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
  payload: PaymentEvent;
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

export class NotFoundError extends Error {}
export class ConflictError extends Error {}

export interface ServiceOptions {
  rulesFile: RulesFile;
  reviewer: Reviewer | null;
  llmApply: boolean;
  llmTimeoutMs: number;
  maskSecret?: string;
  now?: () => number;
}

const toReasons = (hits: RuleHit[]): Reason[] => hits.map((h) => ({ rule_id: h.ruleId, score: h.score, reason: h.reason }));

/**
 * Scoring pipeline with persistence: rules, optional second opinion,
 * decision log, review queue and settings. Synchronous SQLite keeps each
 * write atomic without locks.
 */
export class RiskService {
  readonly history: SqliteHistory;
  readonly engine: RiskEngine;
  private ruleConfigs: RuleConfig[];
  private disabled: Set<string>;
  private readonly now: () => number;
  private simCache = new Map<string, SimulationReport>();

  constructor(
    readonly db: DatabaseSync,
    private readonly options: ServiceOptions,
  ) {
    this.now = options.now ?? Date.now;
    this.history = new SqliteHistory(db);
    this.ruleConfigs = options.rulesFile.rules;
    this.disabled = new Set(
      [...this.ruleConfigs.filter((r) => r.enabled === false).map((r) => r.id), ...this.setting<string[]>('disabled_rules', [])],
    );
    const enabled = new Set(this.setting<string[]>('enabled_rules', []));
    for (const id of enabled) this.disabled.delete(id);
    this.engine = new RiskEngine([], this.setting('thresholds', options.rulesFile.thresholds), (rule, err) =>
      console.error(`Rule ${rule.id} failed:`, (err as Error).message),
    );
    this.rebuildRules();
  }

  private setting<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : fallback;
  }

  private saveSetting(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }

  private rebuildRules(): void {
    this.engine.setRules(buildRules(this.ruleConfigs.map((r) => ({ ...r, enabled: !this.disabled.has(r.id) }))));
    this.simCache.clear();
  }

  get reviewerName(): string | null {
    return this.options.reviewer?.name ?? null;
  }

  async score(
    raw: PaymentEvent,
    opts: { source?: string; label?: string | null; receivedAt?: number } = {},
  ): Promise<ScoreResponse> {
    const source = opts.source ?? 'api';
    const label = opts.label ?? null;
    const started = performance.now();
    const existing = this.getDecision(raw.id);
    if (existing) return { ...this.toResponse(existing), duplicate: true };

    const event = normalizeEvent(raw);
    const thresholds = { ...this.engine.thresholds };
    const result = this.engine.score(event, this.history);
    // Build the review case before recording, so "past payments" excludes this one.
    const reviewCase = result.decision === 'review' && this.options.reviewer ? buildCase(event, result, thresholds, this.history) : null;
    this.history.record(event, 'pending');

    let decision = result.decision;
    let decidedBy: DecidedBy = 'rules';
    let opinion: SecondOpinion | null = null;
    if (reviewCase && this.options.reviewer) {
      const out = await getSecondOpinion(this.options.reviewer, reviewCase, {
        apply: this.options.llmApply,
        timeoutMs: this.options.llmTimeoutMs,
        ...(this.options.maskSecret ? { maskSecret: this.options.maskSecret } : {}),
      });
      opinion = out.opinion;
      if (out.decision !== decision) {
        decision = out.decision;
        decidedBy = 'llm';
      }
    }

    const receivedAt = opts.receivedAt ?? this.now();
    const latency = performance.now() - started;
    const reasons = toReasons(result.hits);
    const caseId = transaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO decisions (id, ts, received_at, amount, currency, customer_id, email, payload, score, rule_decision,
             decision, decided_by, hits, second_opinion, rules_latency_ms, latency_ms, source, label)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          raw.id, event.ts, receivedAt, event.amount, event.currency, event.customerId, event.email, JSON.stringify(raw),
          result.score, result.decision, decision, decidedBy, JSON.stringify(reasons), opinion ? JSON.stringify(opinion) : null,
          result.latencyMs, latency, source, label,
        );
      const hit = this.db.prepare('INSERT INTO rule_hits (decision_id, rule_id, score, received_at) VALUES (?, ?, ?, ?)');
      for (const h of result.hits) hit.run(raw.id, h.ruleId, h.score, receivedAt);
      if (result.decision !== 'review') return null;
      const status = decision === 'approve' ? 'approved' : decision === 'block' ? 'blocked' : 'open';
      const res = this.db
        .prepare('INSERT INTO cases (decision_id, status, resolved_by, note, created_at, resolved_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(raw.id, status, status === 'open' ? null : 'llm', opinion?.applied ? opinion.reason : null, receivedAt, status === 'open' ? null : receivedAt);
      return Number(res.lastInsertRowid);
    });

    return {
      id: raw.id,
      decision,
      score: result.score,
      reasons,
      rule_decision: result.decision,
      decided_by: decidedBy,
      thresholds,
      second_opinion: opinion ? stripCase(opinion) : null,
      case_id: caseId,
      latency_ms: round(latency),
      rules_latency_ms: round(result.latencyMs),
      duplicate: false,
    };
  }

  /** Records what the processor answered, which the card testing rule depends on. */
  setOutcome(id: string, authResult: AuthResult): void {
    if (!this.getDecision(id)) throw new NotFoundError(`No scored payment with id ${id}`);
    this.history.setAuthResult(id, authResult);
  }

  getDecision(id: string): DecisionRow | undefined {
    const row = this.db.prepare('SELECT * FROM decisions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? parseDecision(row) : undefined;
  }

  listDecisions(opts: { limit: number; after?: number }): DecisionRow[] {
    const rows = this.db
      .prepare(
        opts.after === undefined
          ? 'SELECT * FROM decisions ORDER BY received_at DESC, rowid DESC LIMIT ?'
          : 'SELECT * FROM decisions WHERE received_at > ? ORDER BY received_at DESC, rowid DESC LIMIT ?',
      )
      .all(...(opts.after === undefined ? [opts.limit] : [opts.after, opts.limit])) as Record<string, unknown>[];
    return rows.map(parseDecision);
  }

  listCases(status: 'open' | 'resolved', limit = 50): CaseRow[] {
    const rows = this.db
      .prepare(
        `SELECT c.id AS case_id, c.status, c.resolved_by, c.note, c.created_at, c.resolved_at, d.*
           FROM cases c JOIN decisions d ON d.id = c.decision_id
          WHERE ${status === 'open' ? "c.status = 'open'" : "c.status <> 'open'"}
          ORDER BY ${status === 'open' ? 'c.created_at DESC' : 'c.resolved_at DESC'}, c.id DESC LIMIT ?`,
      )
      .all(limit) as Record<string, unknown>[];
    return rows.map(toCase);
  }

  getCase(id: number): CaseRow | undefined {
    const row = this.db
      .prepare(
        `SELECT c.id AS case_id, c.status, c.resolved_by, c.note, c.created_at, c.resolved_at, d.*
           FROM cases c JOIN decisions d ON d.id = c.decision_id WHERE c.id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? toCase(row) : undefined;
  }

  /** An analyst closes a case. They can also overrule a case the LLM resolved. */
  resolveCase(id: number, decision: 'approve' | 'block', note: string | undefined): CaseRow {
    const c = this.getCase(id);
    if (!c) throw new NotFoundError(`No case ${id}`);
    if (c.resolved_by === 'analyst') throw new ConflictError(`Case ${id} was already resolved by an analyst`);
    transaction(this.db, () => {
      this.db
        .prepare(`UPDATE cases SET status = ?, resolved_by = 'analyst', note = ?, resolved_at = ? WHERE id = ?`)
        .run(decision === 'approve' ? 'approved' : 'blocked', note ?? null, this.now(), id);
      this.db.prepare(`UPDATE decisions SET decision = ?, decided_by = 'analyst' WHERE id = ?`).run(decision, c.decision.id);
    });
    return this.getCase(id)!;
  }

  rules() {
    const since = this.now() - 24 * 3600_000;
    const total = (this.db.prepare('SELECT count(*) AS n FROM decisions WHERE received_at >= ?').get(since) as { n: number }).n;
    const hits = new Map(
      (this.db.prepare('SELECT rule_id, count(*) AS n FROM rule_hits WHERE received_at >= ? GROUP BY rule_id').all(since) as {
        rule_id: string;
        n: number;
      }[]).map((r) => [r.rule_id, r.n]),
    );
    const built = new Map(buildRules(this.ruleConfigs.map((r) => ({ ...r, enabled: true }))).map((r) => [r.id, r]));
    return this.ruleConfigs.map((cfg) => ({
      id: cfg.id,
      type: cfg.type,
      name: built.get(cfg.id)!.name,
      description: built.get(cfg.id)!.description,
      enabled: !this.disabled.has(cfg.id),
      score: cfg.score,
      params: cfg.params,
      hits_24h: hits.get(cfg.id) ?? 0,
      hit_rate_24h: total ? (hits.get(cfg.id) ?? 0) / total : 0,
    }));
  }

  setRuleEnabled(id: string, enabled: boolean): void {
    if (!this.ruleConfigs.some((r) => r.id === id)) throw new NotFoundError(`No rule ${id}`);
    if (enabled) this.disabled.delete(id);
    else this.disabled.add(id);
    const defaults = new Set(this.ruleConfigs.filter((r) => r.enabled === false).map((r) => r.id));
    this.saveSetting('disabled_rules', [...this.disabled].filter((r) => !defaults.has(r)));
    this.saveSetting('enabled_rules', [...defaults].filter((r) => !this.disabled.has(r)));
    this.rebuildRules();
  }

  get thresholds(): Thresholds {
    return { ...this.engine.thresholds };
  }

  setThresholds(t: unknown): Thresholds {
    const valid = validateThresholds(t);
    this.engine.thresholds = valid;
    this.saveSetting('thresholds', valid);
    this.simCache.clear();
    return valid;
  }

  stats() {
    const since = this.now() - 24 * 3600_000;
    const decisions = this.db
      .prepare('SELECT decision, decided_by, count(*) AS n FROM decisions WHERE received_at >= ? GROUP BY decision, decided_by')
      .all(since) as { decision: Decision; decided_by: DecidedBy; n: number }[];
    const latencies = (this.db
      .prepare('SELECT rules_latency_ms AS l FROM decisions WHERE received_at >= ? ORDER BY rules_latency_ms')
      .all(since) as { l: number }[]).map((r) => r.l);
    const open = (this.db.prepare(`SELECT count(*) AS n FROM cases WHERE status = 'open'`).get() as { n: number }).n;
    const counts: Record<Decision, number> = { approve: 0, review: 0, block: 0 };
    const by: Record<DecidedBy, number> = { rules: 0, llm: 0, analyst: 0 };
    for (const d of decisions) {
      counts[d.decision] += d.n;
      by[d.decided_by] += d.n;
    }
    const pct = (p: number) => (latencies.length ? round(latencies[Math.min(latencies.length - 1, Math.floor(p * latencies.length))]!) : 0);
    return {
      window_hours: 24,
      total: latencies.length,
      decisions: counts,
      decided_by: by,
      open_cases: open,
      rules_latency_ms: { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) },
      reviewer: this.reviewerName,
    };
  }

  /** Replays a generated dataset with the current rules and thresholds. Cached per seed and size. */
  simulate(seed: number, size: number): SimulationReport {
    const key = `${seed}:${size}`;
    const cached = this.simCache.get(key);
    if (cached) return cached;
    const report = simulate(generateDataset({ seed, size }), {
      rules: this.ruleConfigs.map((r) => ({ ...r, enabled: !this.disabled.has(r.id) })),
      thresholds: this.thresholds,
    });
    this.simCache.set(key, report);
    return report;
  }

  isEmpty(): boolean {
    return !this.db.prepare('SELECT 1 FROM decisions LIMIT 1').get();
  }

  /**
   * Loads the bundled dataset as history, shifted so its last payment is
   * now, so the dashboard has a feed, a queue and real hit rates on first run.
   */
  async seed(dataset: LabeledTransaction[], now = this.now()): Promise<number> {
    const last = Date.parse(dataset[dataset.length - 1]!.event.timestamp);
    const shift = now - last;
    let count = 0;
    for (const tx of dataset) {
      const ts = Date.parse(tx.event.timestamp) + shift;
      const event: PaymentEvent = {
        ...tx.event,
        id: `seed_${tx.event.id}`,
        timestamp: new Date(ts).toISOString(),
        customer: { ...tx.event.customer, created_at: new Date(Date.parse(tx.event.customer.created_at) + shift).toISOString() },
      };
      // Seeded rows are "received" at their own time so 24h stats look like real traffic.
      const res = await this.score(event, { source: 'seed', label: tx.label.pattern, receivedAt: ts });
      this.history.setAuthResult(event.id, res.decision === 'block' ? 'declined' : tx.auth_result);
      count++;
    }
    return count;
  }

  private toResponse(d: DecisionRow): ScoreResponse {
    const c = this.db.prepare('SELECT id FROM cases WHERE decision_id = ?').get(d.id) as { id: number } | undefined;
    return {
      id: d.id,
      decision: d.decision,
      score: d.score,
      reasons: d.reasons,
      rule_decision: d.rule_decision,
      decided_by: d.decided_by,
      thresholds: this.thresholds,
      second_opinion: d.second_opinion ? stripCase(d.second_opinion) : null,
      case_id: c?.id ?? null,
      latency_ms: round(d.latency_ms),
      rules_latency_ms: round((this.db.prepare('SELECT rules_latency_ms AS l FROM decisions WHERE id = ?').get(d.id) as { l: number }).l),
      duplicate: false,
    };
  }
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function stripCase(o: SecondOpinion): Omit<SecondOpinion, 'masked_case'> {
  const { masked_case: _drop, ...rest } = o;
  return rest;
}

function parseDecision(r: Record<string, unknown>): DecisionRow {
  return {
    id: r.id as string,
    ts: r.ts as number,
    received_at: r.received_at as number,
    amount: r.amount as number,
    currency: r.currency as string,
    customer_id: r.customer_id as string,
    email: r.email as string,
    score: r.score as number,
    rule_decision: r.rule_decision as Decision,
    decision: r.decision as Decision,
    decided_by: r.decided_by as DecidedBy,
    reasons: JSON.parse(r.hits as string) as Reason[],
    second_opinion: r.second_opinion ? (JSON.parse(r.second_opinion as string) as SecondOpinion) : null,
    latency_ms: r.latency_ms as number,
    source: r.source as string,
    label: (r.label as string | null) ?? null,
    payload: JSON.parse(r.payload as string) as PaymentEvent,
  };
}

function toCase(r: Record<string, unknown>): CaseRow {
  return {
    id: r.case_id as number,
    status: r.status as CaseRow['status'],
    resolved_by: (r.resolved_by as CaseRow['resolved_by']) ?? null,
    note: (r.note as string | null) ?? null,
    created_at: r.created_at as number,
    resolved_at: (r.resolved_at as number | null) ?? null,
    decision: parseDecision(r),
  };
}
