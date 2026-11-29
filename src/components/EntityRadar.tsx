import React, { useId, useState } from 'react';
import { motion } from 'framer-motion';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import {
  FINGERPRINT_AXES,
  FINGERPRINT_LABELS,
  type EntityFingerprint,
} from '../utils/entityFingerprint';

interface EntityRadarProps {
  /** Six values, already normalised to 0-100 (values outside are clamped). */
  values: number[];
  /** One label per value, used for the axis tooltips. */
  labels: string[];
  colour: string;
  /** Width and height in px. */
  size: number;
  /** Raw values shown in the axis tooltips (defaults to the normalised values). */
  rawValues?: (number | string)[];
  /** Draw axis labels around the chart (only sensible at about 160 px and up). */
  showAxisLabels?: boolean;
  /** Shorter names for the labels drawn around the chart (defaults to `labels`). */
  axisLabels?: string[];
  /** Position when embedded inside another <svg> (the graph). */
  x?: number;
  y?: number;
  className?: string;
}

// Point at `pct` (0-100) along axis `i` of `n`, starting at 12 o'clock and going clockwise.
function point(i: number, n: number, pct: number, r: number, c: number): [number, number] {
  const a = (Math.PI * 2 * i) / n - Math.PI / 2;
  const d = (Math.max(0, Math.min(100, pct)) / 100) * r;
  return [c + Math.cos(a) * d, c + Math.sin(a) * d];
}

// Hand-written SVG radar (no chart library): grid rings, axes, the value polygon, and per-axis hover tooltips.
export const EntityRadar: React.FC<EntityRadarProps> = ({
  values,
  labels,
  colour,
  size,
  rawValues,
  showAxisLabels = false,
  axisLabels,
  x,
  y,
  className,
}) => {
  const reduced = usePrefersReducedMotion();
  const [hover, setHover] = useState<number | null>(null);
  const uid = useId().replace(/:/g, '');
  const n = values.length;
  const pad = showAxisLabels ? size * 0.22 : size * 0.08;
  const c = size / 2;
  const r = c - pad;
  const poly = values.map((v, i) => point(i, n, v, r, c).join(',')).join(' ');
  const small = size < 120;

  return (
    <svg
      x={x}
      y={y}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={className}
      role="img"
      aria-label={labels.map((l, i) => `${l}: ${rawValues?.[i] ?? values[i]}`).join(', ')}
      style={{ overflow: 'visible' }}
    >
      {/* grid rings at 25/50/75/100 */}
      {[25, 50, 75, 100].map((ring) => (
        <polygon
          key={ring}
          points={values.map((_, i) => point(i, n, ring, r, c).join(',')).join(' ')}
          fill={ring === 100 ? 'rgba(7,10,16,0.75)' : 'none'}
          stroke="rgba(148,163,184,0.18)"
          strokeWidth={small ? 0.5 : 0.8}
        />
      ))}
      {/* axes */}
      {values.map((_, i) => {
        const [ex, ey] = point(i, n, 100, r, c);
        return <line key={i} x1={c} y1={c} x2={ex} y2={ey} stroke="rgba(148,163,184,0.22)" strokeWidth={small ? 0.5 : 0.8} />;
      })}

      {/* value polygon: sweeps in from the centre unless reduced motion is preferred */}
      <motion.g
        initial={reduced ? false : { scale: 0, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.45, ease: 'easeOut' }}
        style={{ transformOrigin: `${c}px ${c}px`, transformBox: 'view-box' }}
      >
        <defs>
          <radialGradient id={`rg_${uid}`}>
            <stop offset="0%" stopColor={colour} stopOpacity="0.15" />
            <stop offset="100%" stopColor={colour} stopOpacity="0.45" />
          </radialGradient>
        </defs>
        <polygon points={poly} fill={`url(#rg_${uid})`} stroke={colour} strokeWidth={small ? 1 : 1.6} strokeLinejoin="round" />
        {!small &&
          values.map((v, i) => {
            const [px, py] = point(i, n, v, r, c);
            return <circle key={i} cx={px} cy={py} r={hover === i ? 3.5 : 2.2} fill={colour} />;
          })}
      </motion.g>

      {/* axis labels */}
      {showAxisLabels &&
        (axisLabels ?? labels).map((l, i) => {
          // Keep every label inside the radar's own box: top/bottom labels sit past their corner, side labels are
          // pinned to the left/right edge just above (upper corners) or below (lower corners) their corner.
          const [vx, vy] = point(i, n, 100, r, c);
          const centred = Math.abs(vx - c) < 2;
          const gap = Math.max(9, size * 0.05);
          const lx = centred ? vx : vx > c ? size : 0;
          const ly = centred ? vy + (vy < c ? -gap : gap) : vy + (vy < c ? -gap : gap);
          return (
            <text
              key={l}
              x={lx}
              y={ly}
              textAnchor={centred ? 'middle' : vx > c ? 'end' : 'start'}
              dominantBaseline="middle"
              fontSize={Math.max(8, size * 0.038)}
              fontFamily="monospace"
              fill={hover === i ? '#E2E8F0' : '#94A3B8'}
            >
              {l}
            </text>
          );
        })}

      {/* hover wedges: one invisible slice per axis; a native <title> also serves keyboard/screen-reader users */}
      {values.map((_, i) => {
        const [ax, ay] = point(i - 0.5, n, 100, r + pad * 0.5, c);
        const [bx, by] = point(i + 0.5, n, 100, r + pad * 0.5, c);
        return (
          <path
            key={i}
            d={`M${c},${c} L${ax},${ay} L${bx},${by} Z`}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          >
            <title>{`${labels[i]}: ${rawValues?.[i] ?? values[i]}`}</title>
          </path>
        );
      })}

      {/* custom tooltip (larger radars) */}
      {hover !== null && !small && (() => {
        const text = `${labels[hover]}: ${rawValues?.[hover] ?? values[hover]}`;
        const w = text.length * 6.2 + 12;
        const [hx, hy] = point(hover, n, Math.max(values[hover], 30), r, c);
        const tx = Math.min(Math.max(hx - w / 2, 0), size - w);
        const ty = Math.min(Math.max(hy - 26, 0), size - 18);
        return (
          <g pointerEvents="none">
            <rect x={tx} y={ty} width={w} height={18} rx={4} fill="#0B0F17" stroke={colour} strokeWidth={0.8} />
            <text x={tx + w / 2} y={ty + 12.5} textAnchor="middle" fontSize={10} fontFamily="monospace" fill="#E2E8F0">
              {text}
            </text>
          </g>
        );
      })()}
    </svg>
  );
};

// Formats one raw axis value for display (hours over 48 are shown in days).
export function formatAxisValue(axis: (typeof FINGERPRINT_AXES)[number], v: number): string {
  if (axis === 'timeSpanHours') return v >= 48 ? `${Math.round(v / 24)} d` : `${v} h`;
  if (axis === 'avgConfidence') return `${v}%`;
  if (axis === 'categories') return `${v}/4`;
  return String(v);
}

// Radar for a fingerprint, with raw-value tooltips (convenience wrapper used by the graph and the dossier).
export const FingerprintRadar: React.FC<{ fp: EntityFingerprint; colour: string; size: number; showAxisLabels?: boolean; x?: number; y?: number }> = ({
  fp,
  colour,
  size,
  showAxisLabels,
  x,
  y,
}) => (
  <EntityRadar
    values={FINGERPRINT_AXES.map((a) => fp.normalised[a])}
    labels={FINGERPRINT_AXES.map((a) => FINGERPRINT_LABELS[a])}
    axisLabels={['Mentions', 'Categories', 'Districts', 'Span', 'Fin. links', 'Confidence']}
    rawValues={FINGERPRINT_AXES.map((a) => formatAxisValue(a, fp.raw[a]))}
    colour={colour}
    size={size}
    showAxisLabels={showAxisLabels}
    x={x}
    y={y}
  />
);

// Raw values under a radar, plus a note when the shape could mislead (no data, or all axes equal).
export const FingerprintLegend: React.FC<{ fp: EntityFingerprint; colour: string; compact?: boolean }> = ({ fp, colour, compact }) => (
  <div className={compact ? 'space-y-1' : 'space-y-1.5'}>
    <dl className={`grid grid-cols-2 gap-x-3 gap-y-0.5 font-mono ${compact ? 'text-[9px]' : 'text-[10px]'}`}>
      {FINGERPRINT_AXES.map((a) => (
        <div key={a} className="flex justify-between gap-2">
          <dt className="text-slate-500">{FINGERPRINT_LABELS[a]}</dt>
          <dd className="tabular-nums text-slate-200">{formatAxisValue(a, fp.raw[a])}</dd>
        </div>
      ))}
    </dl>
    {fp.raw.mentions === 0 ? (
      <p className="text-[10px] text-slate-500">No intercepts in the current feed reference this identifier.</p>
    ) : fp.allAxesEqual ? (
      <p className="text-[10px]" style={{ color: colour }}>
        All six axes are equal, so the regular hexagon shows no difference between axes.
      </p>
    ) : null}
    {!compact && (
      <p className="text-[9px] leading-snug text-slate-600">
        Axes are scaled to fixed caps (50 mentions, 4 categories, 10 districts, 168 h, 20 links, 100%) so different identifiers can be compared; values at the cap draw at the edge.
      </p>
    )}
  </div>
);
