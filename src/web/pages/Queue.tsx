import { useState } from 'react';
import { api } from '../api';
import { ago, money } from '../format';
import { usePoll } from '../hooks';
import { useFresh } from '../motion';
import type { CaseRow, Thresholds } from '../types';
import { Badge, Button, Card, ConfirmDialog, Empty, ErrorNote, Opinion, Pills, Reasons, ScoreBar, SkeletonRows, toast } from '../ui';

const STATUSES = [
  { id: 'open', label: 'Open' },
  { id: 'resolved', label: 'Resolved' },
] as const;

export function Queue({ thresholds, onChange }: { thresholds: Thresholds; onChange: () => void }) {
  const [status, setStatus] = useState<'open' | 'resolved'>('open');
  const path = `/cases?status=${status}&limit=50`;
  const { data, error, reload } = usePoll<{ data: CaseRow[] }>(path, 4000);
  const [busy, setBusy] = useState<{ id: number; decision: 'approve' | 'block' } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [blocking, setBlocking] = useState<CaseRow | null>(null);

  async function resolve(c: CaseRow, decision: 'approve' | 'block') {
    setBusy({ id: c.id, decision });
    setActionError(null);
    try {
      const note = notes[c.id]?.trim();
      await api(`/cases/${c.id}/resolve`, { method: 'POST', body: { decision, ...(note ? { note } : {}) } });
      toast('ok', `${decision === 'approve' ? 'Approved' : 'Blocked'} ${money(c.decision.amount, c.decision.currency)} (case #${c.id})`);
      reload();
      onChange();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  // The list can lag one poll behind the picked status.
  const cases = (data?.data ?? []).filter((c) => (status === 'open' ? c.status === 'open' : c.status !== 'open'));
  const fresh = useFresh(data ? cases.map((c) => c.id) : null, status);
  return (
    <Card
      title="Review queue"
      lead="Payments the rules scored between the review and block thresholds. When the second opinion is confident and gives a reason it resolves the case itself; the rest wait here for an analyst."
      actions={<Pills mode="toggle" small label="Case status" items={STATUSES} value={status} onChange={setStatus} />}
    >
      <ErrorNote error={error ?? actionError} />
      {!data && !error && <SkeletonRows rows={4} avatar={false} />}
      {data && cases.length === 0 && <Empty>{status === 'open' ? 'Queue is empty.' : 'No resolved cases yet.'}</Empty>}
      <div className="cases stagger" key={status} aria-live="polite">
        {cases.map((c) => {
          const d = c.decision;
          return (
            <article key={c.id} className={fresh.has(c.id) ? 'case fresh' : 'case'}>
              <div className="case-head">
                <span className="case-amount">{money(d.amount, d.currency)}</span>
                <span className="ellipsis">{d.email}</span>
                <ScoreBar score={d.score} {...thresholds} />
                <span className="muted small nowrap case-meta">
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
                  <Button variant="primary" className="approve" disabled={busy?.id === c.id} loading={busy?.id === c.id && busy.decision === 'approve'} onClick={() => resolve(c, 'approve')}>
                    Approve
                  </Button>
                  <Button variant="danger" disabled={busy?.id === c.id} loading={busy?.id === c.id && busy.decision === 'block'} onClick={() => setBlocking(c)}>
                    Block
                  </Button>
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
      <ConfirmDialog
        open={blocking !== null}
        title="Block this payment?"
        confirmLabel="Block"
        danger
        onCancel={() => setBlocking(null)}
        onConfirm={() => {
          if (blocking) void resolve(blocking, 'block');
          setBlocking(null);
        }}
      >
        {blocking && (
          <p>
            {money(blocking.decision.amount, blocking.decision.currency)} from {blocking.decision.email} will be blocked and case #{blocking.id} closed. This
            cannot be undone here.
          </p>
        )}
      </ConfirmDialog>
    </Card>
  );
}
