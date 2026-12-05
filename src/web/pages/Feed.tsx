import { Fragment, useState } from 'react';
import { ago, money } from '../format';
import { usePoll } from '../hooks';
import { useFresh } from '../motion';
import type { DecisionRow, Thresholds } from '../types';
import { Badge, Button, Card, Empty, ErrorNote, Icon, Opinion, Reasons, ScoreBar, SkeletonRows } from '../ui';

export function Feed({ thresholds }: { thresholds: Thresholds }) {
  const [paused, setPaused] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'flagged'>('all');
  const { data, error } = usePoll<{ data: DecisionRow[] }>('/events?limit=60', paused ? undefined : 2000);
  const rows = (data?.data ?? []).filter((r) => filter === 'all' || r.rule_decision !== 'approve');
  const fresh = useFresh(data ? rows.map((r) => r.id) : null, filter);
  const toggle = (id: string) => setOpen(open === id ? null : id);

  return (
    <Card
      title="Live feed"
      lead={
        <>
          Newest first. Demo traffic adds a synthetic payment every few seconds; anything you send to <code>POST /score</code> shows up here too. Click a
          row for the reasons.
        </>
      }
      actions={
        <div className="row wrap feed-tools">
          <span className={paused ? 'live paused' : 'live'} role="status"><i aria-hidden />{paused ? 'Paused' : 'Live'}</span>
          <select value={filter} onChange={(e) => setFilter(e.target.value as 'all' | 'flagged')} aria-label="Filter" style={{ width: 'auto', height: 36 }}>
            <option value="all">All payments</option>
            <option value="flagged">Review or block only</option>
          </select>
          <Button onClick={() => setPaused((p) => !p)}>
            <Icon name={paused ? 'play' : 'pause'} />
            {paused ? 'Resume' : 'Pause'}
          </Button>
        </div>
      }
    >
      <ErrorNote error={error} />
      {!data && !error && <SkeletonRows rows={8} avatar={false} />}
      {data && rows.length === 0 && <Empty>Nothing yet.</Empty>}
      {rows.length > 0 && (
        <div className="table-wrap" style={{ maxHeight: 640 }}>
          <table>
            <thead>
              <tr>
                <th><span className="sr-only">Details</span></th>
                <th>When</th>
                <th className="col-opt">Payment</th>
                <th className="num">Amount</th>
                <th className="col-opt">Customer</th>
                <th>Score</th>
                <th>Decision</th>
                <th className="col-opt">Top reason</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <Fragment key={r.id}>
                  <tr
                    className={fresh.has(r.id) ? 'clickable fresh' : 'clickable'}
                    tabIndex={0}
                    onClick={() => toggle(r.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggle(r.id);
                      }
                    }}
                    aria-expanded={open === r.id}
                  >
                    <td style={{ paddingRight: 0 }}><span className="chev" aria-hidden><Icon name="chevronRight" size={14} /></span></td>
                    <td className="nowrap muted">{ago(r.received_at)}</td>
                    <td className="nowrap col-opt">
                      <code>{r.id.length > 18 ? `${r.id.slice(0, 18)}...` : r.id}</code>
                      {r.source !== 'api' && <span className="tag">{r.source}</span>}
                    </td>
                    <td className="num nowrap"><strong>{money(r.amount, r.currency)}</strong></td>
                    <td className="ellipsis col-opt" title={r.email}>{r.email}</td>
                    <td className="nowrap">
                      <ScoreBar score={r.score} {...thresholds} />
                    </td>
                    <td className="nowrap">
                      <Badge decision={r.decision} />
                      {r.decided_by !== 'rules' && <span className="muted small"> by {r.decided_by}</span>}
                    </td>
                    <td className="ellipsis small col-opt">{r.reasons[0]?.reason ?? <span className="muted">none</span>}</td>
                  </tr>
                  {open === r.id && (
                    <tr className="detail">
                      <td colSpan={8}>
                        <div className="detail-body">
                          <p className="small">
                            <code>{r.id}</code> · {r.email}
                          </p>
                          <Reasons reasons={r.reasons} />
                          <Opinion op={r.second_opinion} />
                          <p className="muted small">
                            Rules decided {r.rule_decision}. Total latency {Number(r.latency_ms.toFixed(3))} ms.
                          </p>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
