import type { ReactNode } from 'react';
import type { Decision, Reason, SecondOpinion } from './types';

export function Badge({ decision }: { decision: Decision }) {
  return <span className={`badge ${decision}`}>{decision}</span>;
}

export function ScoreBar({ score, review, block }: { score: number; review: number; block: number }) {
  const cls = score >= block ? 'block' : score >= review ? 'review' : 'approve';
  return (
    <span className="scorebar" title={`Score ${score} (review at ${review}, block at ${block})`}>
      <span className={`fill ${cls}`} style={{ width: `${Math.min(100, score)}%` }} />
      <span className="num">{score}</span>
    </span>
  );
}

export function Reasons({ reasons }: { reasons: Reason[] }) {
  if (!reasons.length) return <p className="muted small">No rule fired.</p>;
  return (
    <ul className="reasons">
      {reasons.map((r) => (
        <li key={r.rule_id}>
          <span className="pts">+{r.score}</span> {r.reason} <code className="muted">{r.rule_id}</code>
        </li>
      ))}
    </ul>
  );
}

export function Opinion({ op }: { op: SecondOpinion | null }) {
  if (!op) return null;
  return (
    <div className="opinion">
      <div className="small">
        <strong>Second opinion</strong> <span className="muted">({op.provider}, {op.latency_ms} ms)</span>
        {op.suggested && (
          <>
            {' '}suggested <Badge decision={op.suggested} />
          </>
        )}
      </div>
      <p className="small">{op.reason}</p>
      <p className="muted small">
        {op.note}.
        {op.masked_reason !== op.reason && (
          <>
            {' '}The model saw: <code>{op.masked_reason}</code>
          </>
        )}
      </p>
    </div>
  );
}

export function Card({ title, actions, children, className }: { title: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className ?? ''}`}>
      <div className="card-head">
        <h2>{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function ErrorNote({ error }: { error: string | null }) {
  return error ? (
    <p className="error" role="alert">
      {error}
    </p>
  ) : null;
}
