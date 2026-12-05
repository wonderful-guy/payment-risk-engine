import { useState } from 'react';
import { api, ApiError } from '../api';
import type { ScoreResponse, Thresholds } from '../types';
import { Badge, Button, Card, Empty, ErrorNote, Opinion, Reasons, ScoreBar } from '../ui';

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const daysAgo = (d: number) => minutesAgo(d * 1440);

// Each preset is a plain POST /score body. Customer ids are unique per click
// so velocity rules do not carry over between tries.
const PRESETS: Record<string, () => object> = {
  'Normal purchase': () => ({
    amount: 4599,
    currency: 'USD',
    ip: '198.51.100.24',
    ip_geo: { country: 'US', lat: 40.71, lon: -74.0, city: 'New York' },
    customer: { id: `cus_try_${Date.now()}`, email: 'maya.lindqvist@example.com', created_at: daysAgo(400) },
    card: { bin: '424242', last4: '4242', country: 'US' },
    merchant: 'Lumen Audio',
  }),
  'New account, throwaway email, foreign card': () => ({
    amount: 189900,
    currency: 'USD',
    ip: '203.0.113.77',
    ip_geo: { country: 'US', lat: 34.05, lon: -118.24, city: 'Los Angeles' },
    customer: { id: `cus_try_${Date.now()}`, email: 'deal.hunter.88@mailinator.com', phone: '+1 202 555 0143', created_at: minutesAgo(40) },
    card: { bin: '431940', last4: '0007', country: 'GB' },
    merchant: 'Kitebird Games',
    description: 'Gift for my brother, call me on +1 202 555 0143 if anything',
  }),
  'Large first payment, everything else clean': () => ({
    amount: 64000,
    currency: 'USD',
    ip: '198.51.100.90',
    ip_geo: { country: 'US', lat: 41.88, lon: -87.63, city: 'Chicago' },
    customer: { id: `cus_try_${Date.now()}`, email: 'owen.pryce@example.net', created_at: daysAgo(1) },
    card: { bin: '424242', last4: '1881', country: 'US' },
  }),
};

export function TryIt({ thresholds }: { thresholds: Thresholds }) {
  const first = Object.keys(PRESETS)[1]!;
  const [body, setBody] = useState(() => JSON.stringify(PRESETS[first]!(), null, 2));
  const [preset, setPreset] = useState<string | null>(first);
  const [result, setResult] = useState<ScoreResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      setError('The body is not valid JSON.');
      return;
    }
    setBusy(true);
    try {
      setResult(await api<ScoreResponse>('/score', { method: 'POST', body: parsed }));
    } catch (e) {
      const details = e instanceof ApiError ? (e.details as { errors?: string[] } | undefined)?.errors : undefined;
      setError(details ? `${e instanceof Error ? e.message : ''}: ${details.join('; ')}` : (e as Error).message);
      setResult(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid two stagger">
      <Card title="POST /score" lead="Start from a preset or edit the JSON. Amounts are in minor units (cents).">
        <div className="presets" role="group" aria-label="Presets">
          {Object.keys(PRESETS).map((name) => (
            <button
              key={name}
              type="button"
              className="preset"
              aria-pressed={preset === name}
              onClick={() => {
                setPreset(name);
                setBody(JSON.stringify(PRESETS[name]!(), null, 2));
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <label className="sr-only" htmlFor="body">Request body</label>
        <textarea
          id="body"
          spellCheck={false}
          value={body}
          onChange={(e) => {
            setPreset(null);
            setBody(e.target.value);
          }}
          rows={22}
        />
        <Button variant="primary" size="lg" onClick={submit} loading={busy}>
          Score payment
        </Button>
        {error && <div style={{ marginTop: 12 }}><ErrorNote error={error} /></div>}
      </Card>
      <Card title="Result">
        <div aria-live="polite">
          {!result && <Empty>Pick a preset or edit the JSON, then score it. Amounts are in minor units (cents).</Empty>}
          {result && (
            <div className="result" key={result.id + result.latency_ms}>
              <div className="result-head">
                <span className="result-score" title="Score">{result.score}</span>
                <Badge decision={result.decision} />
                <ScoreBar score={result.score} {...thresholds} />
                <span className="muted small">
                  rules said {result.rule_decision}, decided by {result.decided_by}, {result.latency_ms} ms total ({result.rules_latency_ms} ms rules)
                </span>
              </div>
              <Reasons reasons={result.reasons} />
              <Opinion op={result.second_opinion} />
              <details>
                <summary className="small">Raw response</summary>
                <pre>{JSON.stringify(result, null, 2)}</pre>
              </details>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
