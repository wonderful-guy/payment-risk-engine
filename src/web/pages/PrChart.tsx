import { useState } from 'react';
import type { Confusion } from '../types';

const W = 760;
const H = 300;
const PAD = { left: 44, right: 16, top: 16, bottom: 36 };
const iw = W - PAD.left - PAD.right;
const ih = H - PAD.top - PAD.bottom;
const x = (t: number) => PAD.left + ((t - 1) / 99) * iw;
const y = (v: number) => PAD.top + (1 - v) * ih;

type Curve = (Confusion & { threshold: number })[];
type Key = 'precision' | 'recall' | 'flaggedRate';

/** Splits the curve into runs of points where the value exists. */
function runs(curve: Curve, key: Key): [number, number][][] {
  const out: [number, number][][] = [];
  let run: [number, number][] = [];
  for (const p of curve) {
    const v = p[key];
    if (v === null) {
      if (run.length) out.push(run);
      run = [];
    } else run.push([x(p.threshold), y(v)]);
  }
  if (run.length) out.push(run);
  return out;
}

const line = (pts: [number, number][]) => pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join('');
const path = (curve: Curve, key: Key) => runs(curve, key).map(line).join('');
const area = (curve: Curve, key: Key) =>
  runs(curve, key)
    .filter((r) => r.length > 1)
    .map((r) => `${line(r)}L${r[r.length - 1]![0].toFixed(1)},${y(0)}L${r[0]![0].toFixed(1)},${y(0)}Z`)
    .join('');

const show = (v: number | null | undefined) => (v == null ? 'n/a' : `${(v * 100).toFixed(1)}%`);

/**
 * Precision, recall and flagged share against the review threshold, drawn
 * as plain SVG. Click or drag on the chart to move the threshold. Hover
 * shows the values at that threshold.
 */
export function PrChart({
  curve,
  threshold,
  current,
  onPick,
}: {
  curve: Curve;
  threshold: number;
  current: number;
  onPick: (t: number) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const point = curve.find((p) => p.threshold === threshold);
  const hovered = hover === null ? undefined : curve.find((p) => p.threshold === hover);
  const at = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    return Math.min(100, Math.max(1, Math.round(1 + ((px - PAD.left) / iw) * 99)));
  };
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const t = at(e);
    if (e.pointerType === 'mouse') setHover(t);
    if (e.type === 'pointerdown' || e.buttons === 1) onPick(t);
  };
  const dots = (p: (Confusion & { threshold: number }) | undefined, r: number) =>
    p && (
      <>
        <circle cx={x(p.threshold)} cy={y(p.flaggedRate)} r={r - 1} className="pt flagged" />
        {p.recall != null && <circle cx={x(p.threshold)} cy={y(p.recall)} r={r} className="pt recall" />}
        {p.precision != null && <circle cx={x(p.threshold)} cy={y(p.precision)} r={r} className="pt precision" />}
      </>
    );

  return (
    <figure className="chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Precision and recall by review threshold. At ${threshold}: precision ${point?.precision?.toFixed(2) ?? 'n/a'}, recall ${point?.recall?.toFixed(2) ?? 'n/a'}.`}
        onPointerDown={move}
        onPointerMove={move}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="pr-precision" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#3b5bfd" stopOpacity=".10" />
            <stop offset="1" stopColor="#3b5bfd" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="pr-recall" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#0f9f6e" stopOpacity=".10" />
            <stop offset="1" stopColor="#0f9f6e" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} className="gridline" />
            <text x={PAD.left - 8} y={y(v) + 4} textAnchor="end" className="axis">
              {Math.round(v * 100)}%
            </text>
          </g>
        ))}
        {[1, 20, 40, 60, 80, 100].map((t) => (
          <text key={t} x={x(t)} y={H - PAD.bottom + 18} textAnchor="middle" className="axis">
            {t}
          </text>
        ))}
        <text x={PAD.left + iw / 2} y={H - 4} textAnchor="middle" className="axis">
          review threshold (score)
        </text>

        <path d={area(curve, 'recall')} fill="url(#pr-recall)" className="area" />
        <path d={area(curve, 'precision')} fill="url(#pr-precision)" className="area" />
        <path d={path(curve, 'flaggedRate')} className="line flagged" />
        <path d={path(curve, 'recall')} className="line recall draw" pathLength={1} />
        <path d={path(curve, 'precision')} className="line precision draw" pathLength={1} />

        <line x1={x(current)} x2={x(current)} y1={PAD.top} y2={PAD.top + ih} className="marker saved" />
        {hover !== null && hover !== threshold && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + ih} className="marker hover" />}
        <line x1={x(threshold)} x2={x(threshold)} y1={PAD.top} y2={PAD.top + ih} className="marker" />
        {dots(point, 4.5)}
        {hover !== threshold && dots(hovered, 4)}
      </svg>
      {hovered && (
        <div className="tip" style={hovered.threshold > 55 ? { right: `${100 - (x(hovered.threshold) / W) * 100 + 2}%` } : { left: `${(x(hovered.threshold) / W) * 100 + 2}%` }}>
          <div><strong>Threshold {hovered.threshold}</strong></div>
          <div><span><i className="sw precision" />Precision</span><strong>{show(hovered.precision)}</strong></div>
          <div><span><i className="sw recall" />Recall</span><strong>{show(hovered.recall)}</strong></div>
          <div><span><i className="sw flagged" />Flagged</span><strong>{show(hovered.flaggedRate)}</strong></div>
        </div>
      )}
      <figcaption className="legend small">
        <span><i className="sw precision" /> Precision</span>
        <span><i className="sw recall" /> Recall</span>
        <span><i className="sw flagged" /> Share flagged</span>
        <span><i className="sw saved" /> Saved threshold ({current})</span>
        <span className="muted">Click or drag on the chart to move the threshold.</span>
      </figcaption>
    </figure>
  );
}
