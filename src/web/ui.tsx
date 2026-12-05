import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { useAnimatedNumber } from './motion';
import type { Decision, Reason, SecondOpinion } from './types';

const ICONS = {
  check: 'M3.5 8.5l3 3 6-7',
  alert: 'M8 5v3.5M8 11h.01M8 1.8l6.3 11.2H1.7z',
  x: 'M4 4l8 8M12 4l-8 8',
  chevronRight: 'M6 3.5 10.5 8 6 12.5',
  chevronDown: 'M3.5 6 8 10.5 12.5 6',
  pause: 'M5.5 3.5v9M10.5 3.5v9',
  play: 'M5 3.5v9l7.5-4.5z',
  spark: 'M8 2v3M8 11v3M2 8h3M11 8h3M4 4l1.8 1.8M10.2 10.2 12 12M12 4l-1.8 1.8M5.8 10.2 4 12',
} as const;

export function Icon({ name, size = 16 }: { name: keyof typeof ICONS; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden>
      <path d="M14 2.5 24 6v7.5c0 6-4.2 10.2-10 12-5.8-1.8-10-6-10-12V6z" fill="#3b5bfd" />
      <path d="m9.5 14.2 3.2 3.2 6-6.6" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A whole number that counts from the old value to the new one. */
export function AnimatedNumber({ value }: { value: number }) {
  return <>{Math.round(useAnimatedNumber(value)).toLocaleString('en-US')}</>;
}

export function Badge({ decision }: { decision: Decision }) {
  return <span className={`badge ${decision}`}>{decision}</span>;
}

export function ScoreBar({ score, review, block }: { score: number; review: number; block: number }) {
  const cls = score >= block ? 'block' : score >= review ? 'review' : 'approve';
  return (
    <span className="scorebar" title={`Score ${score} (review at ${review}, block at ${block})`}>
      <span className="track"><span className={`fill ${cls}`} style={{ width: `${Math.min(100, score)}%` }} /></span>
      <span className="val num">{score}</span>
    </span>
  );
}

export function Reasons({ reasons }: { reasons: Reason[] }) {
  if (!reasons.length) return <p className="muted small">No rule fired.</p>;
  return (
    <ul className="reasons">
      {reasons.map((r) => (
        <li key={r.rule_id}>
          <span className="pts">+{r.score}</span>
          <span>{r.reason} <code className="muted">{r.rule_id}</code></span>
        </li>
      ))}
    </ul>
  );
}

export function Opinion({ op }: { op: SecondOpinion | null }) {
  if (!op) return null;
  return (
    <div className="opinion">
      <div className="opinion-head">
        <Icon name="spark" />
        <strong>Second opinion</strong> <span className="muted">({op.provider}, {op.latency_ms} ms)</span>
        {op.suggested && (
          <>
            {' '}suggested <Badge decision={op.suggested} />
          </>
        )}
      </div>
      <p className="small">{op.reason}</p>
      <p className="muted small">
        {op.note}.
        {op.masked_reason !== op.reason && (
          <>
            {' '}The model saw: <code>{op.masked_reason}</code>
          </>
        )}
      </p>
    </div>
  );
}

export function Card({ title, lead, actions, children, className }: { title: ReactNode; lead?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className ?? ''}`}>
      <div className="card-head">
        <h2>{title}</h2>
        {actions}
      </div>
      {lead && <p className="card-lead">{lead}</p>}
      {children}
    </section>
  );
}

export function ErrorNote({ error }: { error: string | null }) {
  return error ? (
    <p className="notice error banner" role="alert">
      <Icon name="alert" />
      <span>{error}</span>
    </p>
  ) : null;
}

/** Pill tabs with an indicator that slides to the active item. */
export function Pills<T extends string>({ items, value, onChange, label, mode, small }: { items: readonly { id: T; label: string; badge?: ReactNode }[]; value: T; onChange: (v: T) => void; label?: string; mode: 'nav' | 'toggle'; small?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [ind, setInd] = useState<{ left: number; width: number } | null>(null);
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const b = el.querySelector<HTMLElement>('[data-active="true"]');
      if (b) setInd({ left: b.offsetLeft, width: b.offsetWidth });
    };
    measure();
    // Keep the active tab in view when the bar scrolls sideways on a phone.
    const scroller = el.parentElement;
    const active = el.querySelector<HTMLElement>('[data-active="true"]');
    if (scroller && active && scroller.scrollWidth > scroller.clientWidth) {
      scroller.scrollTo({ left: active.offsetLeft - (scroller.clientWidth - active.offsetWidth) / 2, behavior: 'smooth' });
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.querySelectorAll('button').forEach((b) => ro.observe(b));
    void document.fonts?.ready.then(measure);
    return () => ro.disconnect();
  }, [value, items]);

  useEffect(() => {
    const id = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(id);
  }, []);

  return (
    <div ref={ref} className={`pills${small ? ' sm' : ''}${ready ? ' ready' : ''}`} role={mode === 'toggle' ? 'group' : undefined} aria-label={mode === 'toggle' ? label : undefined}>
      <span className="pills-ind" aria-hidden style={ind ? { transform: `translateX(${ind.left}px)`, width: ind.width } : { opacity: 0 }} />
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            data-active={active}
            onClick={() => onChange(item.id)}
            {...(mode === 'nav' ? { 'aria-current': active ? ('page' as const) : undefined } : { 'aria-pressed': active })}
          >
            {item.label}
            {item.badge}
          </button>
        );
      })}
    </div>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  block?: boolean;
  loading?: boolean;
};

/** A button that keeps its label and shows a spinner while loading. */
export function Button({ variant = 'secondary', size = 'md', block, loading, disabled, children, className, ...rest }: ButtonProps) {
  const cls = ['btn', variant, size === 'md' ? '' : size, block ? 'block' : '', className ?? ''].filter(Boolean).join(' ');
  return (
    <button {...rest} className={cls} disabled={disabled || loading} aria-busy={loading || undefined}>
      {loading && <span className="spinner" aria-hidden />}
      {children}
    </button>
  );
}

export function Field({ label, help, htmlFor, children }: { label: string; help?: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {help && <span className="help">{help}</span>}
    </div>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <svg width="56" height="44" viewBox="0 0 56 44" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="8" y="6" width="40" height="32" rx="6" />
        <path d="M16 16h24M16 23h16M16 30h10" />
        <path d="m36 29 3 3 5-6" />
      </svg>
      <p>{children}</p>
      {action}
    </div>
  );
}

export function Skeleton({ width = '100%', height = 14 }: { width?: number | string; height?: number }) {
  return <span className="skel" style={{ width, height }} aria-hidden />;
}

/** Placeholder shaped like a list of rows. */
export function SkeletonRows({ rows = 4, avatar = true }: { rows?: number; avatar?: boolean }) {
  return (
    <div className="skel-rows" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div className="skel-row" key={i}>
          {avatar && <span className="skel" style={{ width: 36, height: 36, borderRadius: '50%' }} aria-hidden />}
          <div className="skel-lines">
            <Skeleton width={`${55 - i * 6}%`} />
            <Skeleton width={`${35 - i * 3}%`} height={10} />
          </div>
          <Skeleton width={64} />
        </div>
      ))}
    </div>
  );
}

/** Column header that sorts its table. */
export function SortTh({ label, active, dir, onSort, num, optional }: { label: string; active: boolean; dir: 'asc' | 'desc'; onSort: () => void; num?: boolean; optional?: boolean }) {
  return (
    <th className={[num ? 'num' : '', optional ? 'col-opt' : ''].join(' ').trim() || undefined} aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="th-sort" onClick={onSort}>
        {label}
        <Icon name="chevronDown" size={12} />
      </button>
    </th>
  );
}

/* Toasts: a tiny store so any hook can raise one. */
interface ToastItem { id: number; kind: 'ok' | 'error'; text: string; leaving: boolean }
let toasts: ToastItem[] = [];
let nextToast = 1;
const listeners = new Set<() => void>();
const emit = (next: ToastItem[]) => {
  toasts = next;
  listeners.forEach((l) => l());
};

function dismissToast(id: number) {
  emit(toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
  setTimeout(() => emit(toasts.filter((t) => t.id !== id)), 220);
}

export function toast(kind: 'ok' | 'error', text: string) {
  const id = nextToast++;
  emit([...toasts.slice(-3), { id, kind, text, leaving: false }]);
  setTimeout(() => dismissToast(id), 4200);
}

export function Toaster() {
  const items = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => toasts,
  );
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast ${t.kind}${t.leaving ? ' leaving' : ''}`}>
          <span className="toast-icon"><Icon name={t.kind === 'ok' ? 'check' : 'alert'} size={14} /></span>
          <span>{t.text}</span>
          <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>
            <Icon name="x" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** Modal confirm for actions that are hard to undo. */
export function ConfirmDialog({ open, title, children, confirmLabel, danger, onConfirm, onCancel }: { open: boolean; title: string; children?: ReactNode; confirmLabel: string; danger?: boolean; onConfirm: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="dialog"
      onClose={onCancel}
      onClick={(e) => {
        if (e.target === ref.current) onCancel();
      }}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm();
        }}
      >
        <div className="dialog-body">
          <h2>{title}</h2>
          {children}
        </div>
        <div className="dialog-foot">
          <Button type="button" onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'}>{confirmLabel}</Button>
        </div>
      </form>
    </dialog>
  );
}
