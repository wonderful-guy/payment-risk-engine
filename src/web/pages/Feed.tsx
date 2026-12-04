import { Fragment, useState } from 'react';
import { ago, money } from '../format';
import { usePoll } from '../hooks';
import type { DecisionRow, Thresholds } from '../types';
import { Badge, Card, ErrorNote, Opinion, Reasons, ScoreBar } from '../ui';

export function Feed({ thresholds }: { thresholds: Thresholds }) {
  const [paused, setPaused] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'flagged'>('all');
  const { data, error } = usePoll<{ data: DecisionRow[] }>('/events?limit=60', paused ? undefined : 2000);
  const rows = (data?.data ?? []).filter((r) => filter === 'all' || r.rule_decision !== 'approve');

  return (
    <Card
      title="Live feed"
      actions={
        <div className="row">
          <select value={filter} onChange={(e) => setFilter(e.target.value as 'all' | 'flagged')} aria-label="Filter">
            <option value="all">All payments</option>
            <option value="flagged">Review or block only</option>
          </select>
          <button className="secondary" onClick={() => setPaused((p) => !p)}>
            {paused ? 'Resume' : 'Pause'}
          </button>
        </div>
      }
    >
      <ErrorNote error={error} />
      <p className="muted small">
        Newest first. Demo traffic adds a synthetic payment every few seconds; anything you send to <code>POST /score</code> shows up here too. Click a row
        for the reasons.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Payment</th>
              <th className="num">Amount</th>
              <th>Customer</th>
              <th>Score</th>
              <th>Decision</th>
              <th>Top reason</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <Fragment key={r.id}>
                <tr className="clickable" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
                  <td className="nowrap muted">{ago(r.received_at)}</td>
                  <td>
                    <code>{r.id.length > 18 ? `${r.id.slice(0, 18)}...` : r.id}</code>
                    {r.source !== 'api' && <span className="tag">{r.source}</span>}
                  </td>
                  <td className="num nowrap">{money(r.amount, r.currency)}</td>
                  <td className="ellipsis" title={r.email}>{r.email}</td>
                  <td>
                    <ScoreBar score={r.score} {...thresholds} />
                  </td>
                  <td className="nowrap">
                    <Badge decision={r.decision} />
                    {r.decided_by !== 'rules' && <span className="muted small"> by {r.decided_by}</span>}
                  </td>
                  <td className="ellipsis small">{r.reasons[0]?.reason ?? <span className="muted">none</span>}</td>
                </tr>
                {open === r.id && (
                  <tr className="detail">
                    <td colSpan={7}>
                      <Reasons reasons={r.reasons} />
                      <Opinion op={r.second_opinion} />
                      <p className="muted small">
                        Rules decided {r.rule_decision}. Total latency {r.latency_ms} ms.
                      </p>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
        {data && rows.length === 0 && <p className="muted">Nothing yet.</p>}
      </div>
    </Card>
  );
}
