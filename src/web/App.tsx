import { useState } from 'react';
import { usePoll } from './hooks';
import { withTransition } from './motion';
import { Feed } from './pages/Feed';
import { Queue } from './pages/Queue';
import { Rules } from './pages/Rules';
import { Simulator } from './pages/Simulator';
import { TryIt } from './pages/TryIt';
import type { Stats, Thresholds } from './types';
import { AnimatedNumber, ErrorNote, Logo, Pills, Skeleton, Toaster } from './ui';

const TABS = [
  { id: 'feed', label: 'Live feed' },
  { id: 'queue', label: 'Review queue' },
  { id: 'rules', label: 'Rules' },
  { id: 'sim', label: 'Simulator' },
  { id: 'try', label: 'Score a payment' },
] as const;
type Tab = (typeof TABS)[number]['id'];

const share = (part: number, total: number) => (total > 0 ? `${((part / total) * 100).toFixed(1)}%` : '0%');

export function App() {
  const [tab, setTab] = useState<Tab>(() => {
    const h = location.hash.slice(1);
    return (TABS.some((t) => t.id === h) ? h : 'feed') as Tab;
  });
  const stats = usePoll<Stats>('/stats', 3000);
  const settings = usePoll<{ thresholds: Thresholds; reviewer: string | null }>('/settings', 5000);
  const thresholds = settings.data?.thresholds ?? { review: 40, block: 75 };
  const go = (t: Tab) => {
    withTransition(() => setTab(t));
    history.replaceState(null, '', `#${t}`);
  };
  const s = stats.data;
  const tabs = TABS.map((t) => (t.id === 'queue' && s ? { ...t, badge: <span className="count">{s.open_cases}</span> } : t));

  return (
    <>
      <header className="top">
        <div className="top-inner">
          <span className="brand"><Logo />payment-risk-engine</span>
          <nav aria-label="Sections">
            <Pills mode="nav" items={tabs} value={tab} onChange={go} />
          </nav>
          <div className="who small">
            <span className="chip">Review at <strong>{thresholds.review}</strong></span>
            <span className="chip">Block at <strong>{thresholds.block}</strong></span>
            <span className="chip">Reviewer <strong>{settings.data?.reviewer ?? 'off'}</strong></span>
          </div>
        </div>
      </header>

      <main className="page">
        <ErrorNote error={stats.error} />
        {s ? (
          <div className="kpis stagger" aria-label="Last 24 hours">
            <Tile label="Scored (24h)" value={<AnimatedNumber value={s.total} />} />
            <Tile label="Approved" cls="approve" value={<AnimatedNumber value={s.decisions.approve} />} delta={share(s.decisions.approve, s.total)} />
            <Tile label="Review" cls="review" value={<AnimatedNumber value={s.decisions.review} />} delta={share(s.decisions.review, s.total)} />
            <Tile label="Blocked" cls="block" value={<AnimatedNumber value={s.decisions.block} />} delta={share(s.decisions.block, s.total)} />
            <Tile label="Decided by LLM / analyst" value={<><AnimatedNumber value={s.decided_by.llm} /> / <AnimatedNumber value={s.decided_by.analyst} /></>} />
            <Tile label="Rules p50 / p95 (ms)" value={`${s.rules_latency_ms.p50} / ${s.rules_latency_ms.p95}`} />
          </div>
        ) : (
          !stats.error && (
            <div className="kpis" aria-busy="true" aria-label="Loading stats">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div className="kpi" key={i}>
                  <Skeleton width="70%" height={11} />
                  <div style={{ marginTop: 12 }}><Skeleton width="50%" height={24} /></div>
                </div>
              ))}
            </div>
          )
        )}
        <div className="view" key={tab}>
          {tab === 'feed' && <Feed thresholds={thresholds} />}
          {tab === 'queue' && <Queue thresholds={thresholds} onChange={stats.reload} />}
          {tab === 'rules' && <Rules thresholds={thresholds} onThresholds={settings.reload} />}
          {tab === 'sim' && <Simulator thresholds={thresholds} onThresholds={settings.reload} />}
          {tab === 'try' && <TryIt thresholds={thresholds} />}
        </div>
      </main>
      <Toaster />
    </>
  );
}

function Tile({ label, value, cls, delta }: { label: string; value: React.ReactNode; cls?: string; delta?: string }) {
  return (
    <div className={`kpi ${cls ?? ''}`}>
      <div className="kpi-label" title={label}>
        {cls && <span className={`dot ${cls}`} aria-hidden />}
        {label}
      </div>
      <div className="kpi-row">
        <div className="kpi-value">{value}</div>
        {delta && <span className="delta" title="Share of scored payments">{delta}</span>}
      </div>
    </div>
  );
}
