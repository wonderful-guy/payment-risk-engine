import type { Confusion } from '../types';

const W = 760;
const H = 300;
const PAD = { left: 44, right: 16, top: 16, bottom: 36 };
const iw = W - PAD.left - PAD.right;
const ih = H - PAD.top - PAD.bottom;
const x = (t: number) => PAD.left + ((t - 1) / 99) * iw;
const y = (v: number) => PAD.top + (1 - v) * ih;

function path(curve: (Confusion & { threshold: number })[], key: 'precision' | 'recall' | 'flaggedRate'): string {
  let d = '';
  let pen = false;
  for (const p of curve) {
    const v = p[key];
    if (v === null) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${x(p.threshold).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  }
  return d;
}

/**
 * Precision, recall and flagged share against the review threshold, drawn
 * as plain SVG. Click or drag on the chart to move the threshold.
 */
export function PrChart({
  curve,
  threshold,
  current,
  onPick,
}: {
  curve: (Confusion & { threshold: number })[];
  threshold: number;
  current: number;
  onPick: (t: number) => void;
}) {
  const point = curve.find((p) => p.threshold === threshold);
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.type === 'pointermove' && e.buttons !== 1) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    onPick(Math.min(100, Math.max(1, Math.round(1 + ((px - PAD.left) / iw) * 99))));
  };

  return (
    <figure className="chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Precision and recall by review threshold. At ${threshold}: precision ${point?.precision?.toFixed(2) ?? 'n/a'}, recall ${point?.recall?.toFixed(2) ?? 'n/a'}.`}
        onPointerDown={pick}
        onPointerMove={pick}
      >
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

        <path d={path(curve, 'flaggedRate')} className="line flagged" />
        <path d={path(curve, 'recall')} className="line recall" />
        <path d={path(curve, 'precision')} className="line precision" />

        <line x1={x(current)} x2={x(current)} y1={PAD.top} y2={PAD.top + ih} className="marker saved" />
        <line x1={x(threshold)} x2={x(threshold)} y1={PAD.top} y2={PAD.top + ih} className="marker" />
        {point?.precision != null && <circle cx={x(threshold)} cy={y(point.precision)} r={4.5} className="dot precision" />}
        {point?.recall != null && <circle cx={x(threshold)} cy={y(point.recall)} r={4.5} className="dot recall" />}
      </svg>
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
