import { useEffect, useState } from 'react';
import { api } from '../api';
import { pct } from '../format';
import { usePoll } from '../hooks';
import { useSort } from '../motion';
import type { RuleInfo, Thresholds } from '../types';
import { Button, Card, ErrorNote, Field, SkeletonRows, SortTh, toast } from '../ui';

const SORTS = {
  name: (r: RuleInfo) => r.name,
  score: (r: RuleInfo) => r.score,
  hits: (r: RuleInfo) => r.hits_24h,
  rate: (r: RuleInfo) => r.hit_rate_24h,
};

export function Rules({ thresholds, onThresholds }: { thresholds: Thresholds; onThresholds: () => void }) {
  const { data, error, reload } = usePoll<{ data: RuleInfo[] }>('/rules', 5000);
  const [actionError, setActionError] = useState<string | null>(null);
  const rules = data?.data ?? [];
  const maxRate = Math.max(0.01, ...rules.map((r) => r.hit_rate_24h));
  const { sorted, key, dir, sortBy } = useSort(rules, SORTS);

  async function toggle(r: RuleInfo) {
    setActionError(null);
    try {
      await api(`/rules/${encodeURIComponent(r.id)}`, { method: 'PATCH', body: { enabled: !r.enabled } });
      toast('ok', `${r.name} turned ${r.enabled ? 'off' : 'on'}`);
      reload();
    } catch (e) {
      setActionError((e as Error).message);
    }
  }

  return (
    <div className="stack stagger">
      <ThresholdForm thresholds={thresholds} onSaved={onThresholds} />
      <Card
        title="Rules"
        lead="Hit rate is the share of payments in the last 24 hours where the rule fired. Turning a rule off applies to new payments at once and is kept across restarts."
      >
        <ErrorNote error={error ?? actionError} />
        {!data && !error && <SkeletonRows rows={6} avatar={false} />}
        {data && (
          <div className="table-wrap" style={{ maxHeight: 'none' }}>
            <table>
              <thead>
                <tr>
                  <th>On</th>
                  <SortTh label="Rule" active={key === 'name'} dir={dir} onSort={() => sortBy('name')} />
                  <SortTh num label="Points" active={key === 'score'} dir={dir} onSort={() => sortBy('score')} />
                  <SortTh num optional label="Hits (24h)" active={key === 'hits'} dir={dir} onSort={() => sortBy('hits')} />
                  <SortTh label="Hit rate" active={key === 'rate'} dir={dir} onSort={() => sortBy('rate')} />
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={r.id} className={r.enabled ? '' : 'off'}>
                    <td>
                      <input className="switch" type="checkbox" role="switch" checked={r.enabled} onChange={() => toggle(r)} aria-label={`Enable ${r.name}`} />
                    </td>
                    <td>
                      <div>
                        <strong>{r.name}</strong> <code className="muted">{r.id}</code>
                      </div>
                      <div className="muted small">{r.description}</div>
                    </td>
                    <td className="num">{r.score}</td>
                    <td className="num col-opt">{r.hits_24h.toLocaleString('en-US')}</td>
                    <td className="nowrap">
                      <span className="hitbar" title={pct(r.hit_rate_24h, 1)}>
                        <span style={{ width: `${(r.hit_rate_24h / maxRate) * 100}%` }} />
                      </span>
                      <span className="small">{pct(r.hit_rate_24h, 1)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

export function ThresholdForm({ thresholds, onSaved }: { thresholds: Thresholds; onSaved: () => void }) {
  const [review, setReview] = useState(String(thresholds.review));
  const [block, setBlock] = useState(String(thresholds.block));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    setReview(String(thresholds.review));
    setBlock(String(thresholds.block));
  }, [thresholds.review, thresholds.block]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const out = await api<{ thresholds: Thresholds }>('/settings', { method: 'PUT', body: { thresholds: { review: Number(review), block: Number(block) } } });
      setMsg(null);
      toast('ok', `Saved: review at ${out.thresholds.review}, block at ${out.thresholds.block}.`);
      onSaved();
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Thresholds">
      <form className="thresholds" onSubmit={save}>
        <Field label="Review at score" htmlFor="thr-review">
          <input id="thr-review" type="number" min={1} max={100} value={review} onChange={(e) => setReview(e.target.value)} />
        </Field>
        <Field label="Block at score" htmlFor="thr-block">
          <input id="thr-block" type="number" min={1} max={100} value={block} onChange={(e) => setBlock(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" loading={busy}>Save</Button>
        <span className="help">Below review: approve. Review up to block: queue. Block and above: block.</span>
      </form>
      {msg && <ErrorNote error={msg.text} />}
    </Card>
  );
}
