import { useEffect, useState } from 'react';
import { api } from '../api';
import { pct } from '../format';
import { usePoll } from '../hooks';
import type { RuleInfo, Thresholds } from '../types';
import { Card, ErrorNote } from '../ui';

export function Rules({ thresholds, onThresholds }: { thresholds: Thresholds; onThresholds: () => void }) {
  const { data, error, reload } = usePoll<{ data: RuleInfo[] }>('/rules', 5000);
  const [actionError, setActionError] = useState<string | null>(null);
  const rules = data?.data ?? [];
  const maxRate = Math.max(0.01, ...rules.map((r) => r.hit_rate_24h));

  async function toggle(r: RuleInfo) {
    setActionError(null);
    try {
      await api(`/rules/${encodeURIComponent(r.id)}`, { method: 'PATCH', body: { enabled: !r.enabled } });
      reload();
    } catch (e) {
      setActionError((e as Error).message);
    }
  }

  return (
    <div className="stack">
      <ThresholdForm thresholds={thresholds} onSaved={onThresholds} />
      <Card title="Rules">
        <p className="muted small">
          Hit rate is the share of payments in the last 24 hours where the rule fired. Turning a rule off applies to new payments at once and is kept
          across restarts.
        </p>
        <ErrorNote error={error ?? actionError} />
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>On</th>
                <th>Rule</th>
                <th className="num">Points</th>
                <th className="num">Hits (24h)</th>
                <th>Hit rate</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.id} className={r.enabled ? '' : 'off'}>
                  <td>
                    <input type="checkbox" checked={r.enabled} onChange={() => toggle(r)} aria-label={`Enable ${r.name}`} />
                  </td>
                  <td>
                    <div>
                      <strong>{r.name}</strong> <code className="muted">{r.id}</code>
                    </div>
                    <div className="muted small">{r.description}</div>
                  </td>
                  <td className="num">{r.score}</td>
                  <td className="num">{r.hits_24h.toLocaleString('en-US')}</td>
                  <td>
                    <span className="hitbar" title={pct(r.hit_rate_24h, 1)}>
                      <span style={{ width: `${(r.hit_rate_24h / maxRate) * 100}%` }} />
                    </span>
                    <span className="small"> {pct(r.hit_rate_24h, 1)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

export function ThresholdForm({ thresholds, onSaved }: { thresholds: Thresholds; onSaved: () => void }) {
  const [review, setReview] = useState(String(thresholds.review));
  const [block, setBlock] = useState(String(thresholds.block));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    setReview(String(thresholds.review));
    setBlock(String(thresholds.block));
  }, [thresholds.review, thresholds.block]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      const out = await api<{ thresholds: Thresholds }>('/settings', { method: 'PUT', body: { thresholds: { review: Number(review), block: Number(block) } } });
      setMsg({ ok: true, text: `Saved: review at ${out.thresholds.review}, block at ${out.thresholds.block}.` });
      onSaved();
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    }
  }

  return (
    <Card title="Thresholds">
      <form className="row wrap" onSubmit={save}>
        <label>
          Review at score
          <input type="number" min={1} max={100} value={review} onChange={(e) => setReview(e.target.value)} />
        </label>
        <label>
          Block at score
          <input type="number" min={1} max={100} value={block} onChange={(e) => setBlock(e.target.value)} />
        </label>
        <button type="submit">Save</button>
        <span className="muted small">Below review: approve. Review up to block: queue. Block and above: block.</span>
      </form>
      {msg && <p className={msg.ok ? 'ok small' : 'error'}>{msg.text}</p>}
    </Card>
  );
}
