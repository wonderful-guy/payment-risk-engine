import { useState } from 'react';
import { usePoll } from './hooks';
import { Feed } from './pages/Feed';
import { Queue } from './pages/Queue';
import { Rules } from './pages/Rules';
import { Simulator } from './pages/Simulator';
import { TryIt } from './pages/TryIt';
import type { Stats, Thresholds } from './types';

const TABS = [
  { id: 'feed', label: 'Live feed' },
  { id: 'queue', label: 'Review queue' },
  { id: 'rules', label: 'Rules' },
  { id: 'sim', label: 'Simulator' },
  { id: 'try', label: 'Score a payment' },
] as const;
type Tab = (typeof TABS)[number]['id'];

export function App() {
  const [tab, setTab] = useState<Tab>(() => {
    const h = location.hash.slice(1);
    return (TABS.some((t) => t.id === h) ? h : 'feed') as Tab;
  });
  const stats = usePoll<Stats>('/stats', 3000);
  const settings = usePoll<{ thresholds: Thresholds; reviewer: string | null }>('/settings', 5000);
  const thresholds = settings.data?.thresholds ?? { review: 40, block: 75 };
  const go = (t: Tab) => {
    setTab(t);
    history.replaceState(null, '', `#${t}`);
  };
  const s = stats.data;

  return (
    <>
      <header className="top">
        <span className="brand">payment-risk-engine</span>
        <nav aria-label="Sections">
          {TABS.map((t) => (
            <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => go(t.id)} aria-current={tab === t.id ? 'page' : undefined}>
              {t.label}
              {t.id === 'queue' && s ? <span className="count">{s.open_cases}</span> : null}
            </button>
          ))}
        </nav>
        <span className="muted small right">
          review at {thresholds.review}, block at {thresholds.block} · reviewer: {settings.data?.reviewer ?? 'off'}
        </span>
      </header>

      <main className="page">
        {stats.error && <p className="error" role="alert">{stats.error}</p>}
        {s && (
          <div className="tiles" aria-label="Last 24 hours">
            <Tile label="Scored (24h)" value={s.total.toLocaleString('en-US')} />
            <Tile label="Approved" value={s.decisions.approve.toLocaleString('en-US')} cls="approve" />
            <Tile label="Review" value={s.decisions.review.toLocaleString('en-US')} cls="review" />
            <Tile label="Blocked" value={s.decisions.block.toLocaleString('en-US')} cls="block" />
            <Tile label="Decided by LLM / analyst" value={`${s.decided_by.llm} / ${s.decided_by.analyst}`} />
            <Tile label="Rules p50 / p95 (ms)" value={`${s.rules_latency_ms.p50} / ${s.rules_latency_ms.p95}`} />
          </div>
        )}
        {tab === 'feed' && <Feed thresholds={thresholds} />}
        {tab === 'queue' && <Queue thresholds={thresholds} onChange={stats.reload} />}
        {tab === 'rules' && <Rules thresholds={thresholds} onThresholds={settings.reload} />}
        {tab === 'sim' && <Simulator thresholds={thresholds} onThresholds={settings.reload} />}
        {tab === 'try' && <TryIt thresholds={thresholds} />}
      </main>
    </>
  );
}

function Tile({ label, value, cls }: { label: string; value: string; cls?: string }) {
  return (
    <div className={`tile ${cls ?? ''}`}>
      <div className="muted small">{label}</div>
      <div className="tile-value">{value}</div>
    </div>
  );
}
