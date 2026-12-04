import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { pct } from '../format';
import type { Confusion, SimulationReport, Thresholds } from '../types';
import { Card, ErrorNote } from '../ui';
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

  const at = useMemo(() => (report ? confusionAt(report.points, threshold) : null), [report, threshold]);

  async function apply() {
    setSaved(null);
    try {
      await api('/settings', { method: 'PUT', body: { thresholds: { review: threshold, block: Math.max(threshold + 1, thresholds.block) } } });
      setSaved(`Review threshold set to ${threshold}.`);
      onThresholds();
      void run();
    } catch (e) {
      setSaved((e as Error).message);
    }
  }

  return (
    <div className="stack">
      <Card
        title="Replay simulator"
        actions={
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void run();
            }}
          >
            <label className="inline">
              Seed <input type="number" min={0} value={seed} onChange={(e) => setSeed(Number(e.target.value))} style={{ width: 90 }} />
            </label>
            <label className="inline">
              Payments <input type="number" min={200} max={20000} step={100} value={size} onChange={(e) => setSize(Number(e.target.value))} style={{ width: 100 }} />
            </label>
            <button type="submit" disabled={busy}>{busy ? 'Running...' : 'Run'}</button>
          </form>
        }
      >
        <p className="muted small">
          Generates a labelled synthetic dataset with injected fraud patterns, replays it through the current rules in time order and compares decisions
          with the labels. The same seed always gives the same data.
        </p>
        <ErrorNote error={error} />
        {report && at && (
          <>
            <div className="tiles inner">
              <Metric label="Payments" value={report.events.toLocaleString('en-US')} />
              <Metric label="Fraud injected" value={`${report.fraud} (${pct(report.fraudRate, 1)})`} />
              <Metric label="Precision" value={pct(at.precision, 1)} hint="of flagged payments, share that were fraud" />
              <Metric label="Recall" value={pct(at.recall, 1)} hint="of fraud, share that was flagged" />
              <Metric label="Flagged" value={pct(at.flaggedRate, 1)} hint="share of all payments sent to review or block" />
              <Metric label="Avg rules latency" value={`${report.avgLatencyMs.toFixed(3)} ms`} />
            </div>

            <div className="slider">
              <label htmlFor="thr">
                Review threshold: <strong>{threshold}</strong>{' '}
                <span className="muted small">
                  (TP {at.tp}, FP {at.fp}, FN {at.fn}, TN {at.tn})
                </span>
              </label>
              <input id="thr" type="range" min={1} max={100} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} />
              <div className="row">
                <button className="secondary" onClick={apply} disabled={threshold === thresholds.review}>
                  Use {threshold} as the live review threshold
                </button>
                {saved && <span className="small muted">{saved}</span>}
              </div>
            </div>

            <PrChart curve={report.curve} threshold={threshold} current={thresholds.review} onPick={setThreshold} />
          </>
        )}
      </Card>

      {report && (
        <div className="grid two">
          <Card title="Per rule">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Rule</th>
                    <th className="num">Hits</th>
                    <th className="num">Hit rate</th>
                    <th className="num">Precision</th>
                    <th className="num">Recall</th>
                  </tr>
                </thead>
                <tbody>
                  {report.rules.map((r) => (
                    <tr key={r.ruleId}>
                      <td>
                        {r.name} <code className="muted">{r.ruleId}</code>
                      </td>
                      <td className="num">{r.hits}</td>
                      <td className="num">{pct(r.hitRate, 1)}</td>
                      <td className="num">{pct(r.precision, 0)}</td>
                      <td className="num">{pct(r.recall, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small">Precision here is the share of the rule's hits that were fraud. Recall is the share of all fraud the rule caught.</p>
          </Card>
          <Card title="Fraud patterns caught (at the saved threshold)">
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
                    <td>{p.pattern.replaceAll('_', ' ')}</td>
                    <td className="num">{p.total}</td>
                    <td className="num">{p.flagged}</td>
                    <td className="num">{pct(p.recall, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">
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
    <div className="tile" title={hint}>
      <div className="muted small">{label}</div>
      <div className="tile-value">{value}</div>
    </div>
  );
}
