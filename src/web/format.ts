const formatters = new Map<string, Intl.NumberFormat>();

export function money(minor: number, currency: string): string {
  const key = currency.toUpperCase();
  let f = formatters.get(key);
  if (!f) {
    try {
      f = new Intl.NumberFormat('en-US', { style: 'currency', currency: key });
    } catch {
      f = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2 });
    }
    formatters.set(key, f);
  }
  return f.format(minor / 100);
}

export const pct = (v: number | null, digits = 0) => (v === null ? 'n/a' : `${(v * 100).toFixed(digits)}%`);

export function time(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
