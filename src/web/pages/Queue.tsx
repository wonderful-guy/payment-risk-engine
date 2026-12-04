import { useState } from 'react';
import { api } from '../api';
import { ago, money } from '../format';
import { usePoll } from '../hooks';
import type { CaseRow, Thresholds } from '../types';
import { Badge, Card, ErrorNote, Opinion, Reasons, ScoreBar } from '../ui';

export function Queue({ thresholds, onChange }: { thresholds: Thresholds; onChange: () => void }) {
  const [status, setStatus] = useState<'open' | 'resolved'>('open');
  const { data, error, reload } = usePoll<{ data: CaseRow[] }>(`/cases?status=${status}&limit=50`, 4000);
  const [busy, setBusy] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});

  async function resolve(id: number, decision: 'approve' | 'block') {
    setBusy(id);
    setActionError(null);
    try {
      const note = notes[id]?.trim();
      await api(`/cases/${id}/resolve`, { method: 'POST', body: { decision, ...(note ? { note } : {}) } });
      reload();
      onChange();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const cases = data?.data ?? [];
  return (
    <Card
      title="Review queue"
      actions={
        <div className="row" role="group" aria-label="Case status">
          <button className={status === 'open' ? '' : 'secondary'} onClick={() => setStatus('open')}>Open</button>
          <button className={status === 'resolved' ? '' : 'secondary'} onClick={() => setStatus('resolved')}>Resolved</button>
        </div>
      }
    >
      <p className="muted small">
        Payments the rules scored between the review and block thresholds. When the second opinion is confident and gives a reason it resolves the case
        itself; the rest wait here for an analyst.
      </p>
      <ErrorNote error={error ?? actionError} />
      {data && cases.length === 0 && <p className="muted">{status === 'open' ? 'Queue is empty.' : 'No resolved cases yet.'}</p>}
      <div className="cases">
        {cases.map((c) => {
          const d = c.decision;
          return (
            <article key={c.id} className="case">
              <div className="case-head">
                <strong>{money(d.amount, d.currency)}</strong>
                <span className="ellipsis">{d.email}</span>
                <ScoreBar score={d.score} {...thresholds} />
                <span className="muted small nowrap">
                  case #{c.id}, {ago(c.created_at)}
                </span>
              </div>
              <Reasons reasons={d.reasons} />
              <Opinion op={d.second_opinion} />
              {c.status === 'open' ? (
                <div className="case-actions">
                  <input
                    placeholder="Note (optional)"
                    aria-label={`Note for case ${c.id}`}
                    value={notes[c.id] ?? ''}
                    maxLength={500}
                    onChange={(e) => setNotes({ ...notes, [c.id]: e.target.value })}
                  />
                  <button className="approve-btn" disabled={busy === c.id} onClick={() => resolve(c.id, 'approve')}>
                    Approve
                  </button>
                  <button className="block-btn" disabled={busy === c.id} onClick={() => resolve(c.id, 'block')}>
                    Block
                  </button>
                </div>
              ) : (
                <p className="small">
                  <Badge decision={c.status === 'approved' ? 'approve' : 'block'} /> by {c.resolved_by}
                  {c.resolved_at ? `, ${ago(c.resolved_at)}` : ''}
                  {c.note ? <span className="muted">: {c.note}</span> : null}
                </p>
              )}
            </article>
          );
        })}
      </div>
    </Card>
  );
}
