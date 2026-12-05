import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { pct } from '../format';
import type { Confusion, SimulationReport, Thresholds } from '../types';
import { useSort } from '../motion';
import { Button, Card, ErrorNote, Field, Skeleton, SortTh, toast } from '../ui';
import { PrChart } from './PrChart';

/** Same maths as the server's confusionAt, run in the browser so the slider is instant. */
function confusionAt(points: [number, 0 | 1][], threshold: number): Confusion {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const [score, fraud] of points) {
    const flagged = score >= threshold;
    if (flagged && fraud) tp++;
    else if (flagged) fp++;
    else if (fraud) fn++;
    else tn++;
  }
  return {
    tp, fp, fn, tn,
    precision: tp + fp ? tp / (tp + fp) : null,
    recall: tp + fn ? tp / (tp + fn) : null,
    flaggedRate: points.length ? (tp + fp) / points.length : 0,
  };
}

type RuleRow = SimulationReport['rules'][number];
const RULE_SORTS = {
  name: (r: RuleRow) => r.name,
  hits: (r: RuleRow) => r.hits,
  hitRate: (r: RuleRow) => r.hitRate,
  precision: (r: RuleRow) => r.precision ?? -1,
  recall: (r: RuleRow) => r.recall ?? -1,
};

export function Simulator({ thresholds, onThresholds }: { thresholds: Thresholds; onThresholds: () => void }) {
  const [seed, setSeed] = useState(42);
  const [size, setSize] = useState(5000);
  const [report, setReport] = useState<SimulationReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [threshold, setThreshold] = useState(thresholds.review);
  const [saved, setSaved] = useState<string | null>(null);

  async function run(s = seed, n = size) {
    setBusy(true);
    setError(null);
    try {
      const r = await api<SimulationReport>('/simulate', { method: 'POST', body: { seed: s, size: n } });
      setReport(r);
      setThreshold(r.thresholds.review);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void run();
    // Run once on open with the defaults.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ruleSort = useSort(report?.rules ?? [], RULE_SORTS);
  const at = useMemo(() => (report ? confusionAt(report.points, threshold) : null), [report, threshold]);

  async function apply() {
    setSaved(null);
    try {
      await api('/settings', { method: 'PUT', body: { thresholds: { review: threshold, block: Math.max(threshold + 1, thresholds.block) } } });
      toast('ok', `Review threshold set to ${threshold}.`);
      onThresholds();
      void run();
    } catch (e) {
      setSaved((e as Error).message);
    }
  }

  return (
    <div className="stack stagger">
      <Card
        title="Replay simulator"
        lead="Generates a labelled synthetic dataset with injected fraud patterns, replays it through the current rules in time order and compares decisions with the labels. The same seed always gives the same data."
        actions={
          <form
            className="head-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run();
            }}
          >
            <Field label="Seed" htmlFor="sim-seed">
              <input id="sim-seed" type="number" min={0} value={seed} onChange={(e) => setSeed(Number(e.target.value))} />
            </Field>
            <Field label="Payments" htmlFor="sim-size">
              <input id="sim-size" type="number" min={200} max={20000} step={100} value={size} onChange={(e) => setSize(Number(e.target.value))} />
            </Field>
            <Button type="submit" variant="primary" loading={busy}>Run</Button>
          </form>
        }
      >
        <ErrorNote error={error} />
        {!report && !error && (
          <div aria-busy="true" aria-label="Running the replay">
            <div className="kpis inner">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div className="kpi" key={i}>
                  <Skeleton width="70%" height={11} />
                  <div style={{ marginTop: 12 }}><Skeleton width="50%" height={22} /></div>
                </div>
              ))}
            </div>
            <Skeleton height={260} />
          </div>
        )}
        {report && at && (
          <>
            <div className="kpis inner">
              <Metric label="Payments" value={report.events.toLocaleString('en-US')} />
              <Metric label="Fraud injected" value={`${report.fraud} (${pct(report.fraudRate, 1)})`} />
              <Metric label="Precision" value={pct(at.precision, 1)} hint="of flagged payments, share that were fraud" />
              <Metric label="Recall" value={pct(at.recall, 1)} hint="of fraud, share that was flagged" />
              <Metric label="Flagged" value={pct(at.flaggedRate, 1)} hint="share of all payments sent to review or block" />
              <Metric label="Avg rules latency" value={`${report.avgLatencyMs.toFixed(3)} ms`} />
            </div>

            <div className="slider">
              <label htmlFor="thr">
                Review threshold: <strong className="slider-value">{threshold}</strong>{' '}
                <span className="muted small">
                  (TP {at.tp}, FP {at.fp}, FN {at.fn}, TN {at.tn})
                </span>
              </label>
              <input
                id="thr"
                type="range"
                min={1}
                max={100}
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                style={{ '--fill': `${((threshold - 1) / 99) * 100}%` } as React.CSSProperties}
              />
              <div className="row">
                <Button onClick={apply} disabled={threshold === thresholds.review}>
                  Use {threshold} as the live review threshold
                </Button>
                {saved && <span className="small neg" role="alert">{saved}</span>}
              </div>
            </div>

            <PrChart curve={report.curve} threshold={threshold} current={thresholds.review} onPick={setThreshold} />
          </>
        )}
      </Card>

      {report && (
        <div className="grid two sim">
          <Card title="Per rule">
            <div className="table-wrap compact">
              <table>
                <thead>
                  <tr>
                    <SortTh label="Rule" active={ruleSort.key === 'name'} dir={ruleSort.dir} onSort={() => ruleSort.sortBy('name')} />
                    <SortTh num label="Hits" active={ruleSort.key === 'hits'} dir={ruleSort.dir} onSort={() => ruleSort.sortBy('hits')} />
                    <SortTh num optional label="Hit rate" active={ruleSort.key === 'hitRate'} dir={ruleSort.dir} onSort={() => ruleSort.sortBy('hitRate')} />
                    <SortTh num label="Precision" active={ruleSort.key === 'precision'} dir={ruleSort.dir} onSort={() => ruleSort.sortBy('precision')} />
                    <SortTh num label="Recall" active={ruleSort.key === 'recall'} dir={ruleSort.dir} onSort={() => ruleSort.sortBy('recall')} />
                  </tr>
                </thead>
                <tbody>
                  {ruleSort.sorted.map((r) => (
                    <tr key={r.ruleId}>
                      <td>
                        {r.name} <code className="muted">{r.ruleId}</code>
                      </td>
                      <td className="num">{r.hits}</td>
                      <td className="num col-opt">{pct(r.hitRate, 1)}</td>
                      <td className="num">{pct(r.precision, 0)}</td>
                      <td className="num">{pct(r.recall, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small" style={{ marginTop: 12 }}>Precision here is the share of the rule's hits that were fraud. Recall is the share of all fraud the rule caught.</p>
          </Card>
          <Card title="Fraud patterns caught (at the saved threshold)">
            <div className="table-wrap compact">
            <table>
              <thead>
                <tr>
                  <th>Pattern</th>
                  <th className="num">Injected</th>
                  <th className="num">Flagged</th>
                  <th className="num">Recall</th>
                </tr>
              </thead>
              <tbody>
                {report.byPattern.map((p) => (
                  <tr key={p.pattern}>
                    <td className="nowrap pattern" style={{ textTransform: 'capitalize' }}>{p.pattern.replaceAll('_', ' ')}</td>
                    <td className="num">{p.total}</td>
                    <td className="num">{p.flagged}</td>
                    <td className="num nowrap">
                      <span className="hitbar pos" aria-hidden><span style={{ width: `${p.recall * 100}%` }} /></span>
                      {pct(p.recall, 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <p className="muted small" style={{ marginTop: 12 }}>
              At review {report.thresholds.review} / block {report.thresholds.block}: {report.decisions.approve} approved, {report.decisions.review} review,{' '}
              {report.decisions.block} blocked. Block-only precision {pct(report.blocked.precision, 1)}, recall {pct(report.blocked.recall, 1)}.
            </p>
          </Card>
        </div>
      )}
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="kpi" title={hint}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
    </div>
  );
}
