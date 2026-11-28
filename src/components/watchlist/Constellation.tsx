import React, { useMemo, useRef, useState } from 'react';
import type { WatchChannel, WatchlistResponse } from '../../services/api';
import { KIND_DASH, KIND_LABEL, STATUS_TEXT, ago, flaggedShare, riskColor } from './shared';

const SIZE = 620;
const CX = SIZE / 2;
const RINGS = [122, 210, 282]; // seeds, hop 1, hop 2+
const RING_NAMES = ['Seed channels', 'Found 1 hop away', 'Found 2 hops away'];

interface NodePos {
  c: WatchChannel;
  x: number;
  y: number;
  r: number;
  angle: number;
  ring: number;
}

/** Radius from posts seen (sqrt, capped) so a 1,000-post channel does not swallow the map. */
function nodeRadius(c: WatchChannel): number {
  return 2.6 + Math.min(7.5, Math.sqrt(c.postsSeen) * 0.7);
}

/** Seeds evenly on the inner ring; each discovered channel near the channel that led to it. */
function layout(channels: WatchChannel[]): NodePos[] {
  const byRing: WatchChannel[][] = [[], [], []];
  channels.forEach((c) => byRing[Math.min(c.source === 'DISCOVERED' ? Math.max(c.depth, 1) : 0, 2)].push(c));
  const angleOf = new Map<string, number>();
  const out: NodePos[] = [];
  byRing.forEach((ring, ri) => {
    if (!ring.length) return;
    let ordered: { c: WatchChannel; pref: number }[];
    if (ri === 0) {
      ordered = [...ring].sort((a, b) => b.flaggedSeen - a.flaggedSeen || a.handle.localeCompare(b.handle)).map((c, i) => ({ c, pref: i }));
    } else {
      ordered = ring
        .map((c) => ({ c, pref: angleOf.get(c.discoveredFrom ?? '') ?? 0 }))
        .sort((a, b) => a.pref - b.pref || a.c.handle.localeCompare(b.c.handle));
    }
    const n = ordered.length;
    // keep each ring's first node aligned with its parent so children fan out beside their parent
    const offset = ri === 0 ? -Math.PI / 2 : ordered[0].pref;
    // Seeds are sorted by flagged count; stepping through positions with a coprime stride spreads the busiest
    // (labelled) channels around the ring instead of bunching them together.
    const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
    let stride = 1;
    if (ri === 0 && n > 3) {
      stride = Math.max(2, Math.round(n * 0.38));
      while (gcd(stride, n) !== 1) stride += 1;
    }
    ordered.forEach(({ c }, i) => {
      const slot = ri === 0 ? (i * stride) % n : i;
      const angle = offset + (2 * Math.PI * slot) / n;
      angleOf.set(c.handle, angle);
      out.push({ c, angle, ring: ri, r: nodeRadius(c), x: CX + RINGS[ri] * Math.cos(angle), y: CX + RINGS[ri] * Math.sin(angle) });
    });
  });
  return out;
}

/** The "wow" element: every tracked channel as a star, rings by discovery distance, lines = mention trail. */
export const Constellation: React.FC<{
  watch: WatchlistResponse;
  selected: string | null;
  pulsing: Set<string>;
  pulseRound: number;
  reduced: boolean;
  onSelect: (key: string) => void;
}> = ({ watch, selected, pulsing, pulseRound, reduced, onSelect }) => {
  const wrap = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ key: string; x: number; y: number } | null>(null);

  const nodes = useMemo(() => layout(watch.channels.filter((c) => c.status !== 'REMOVED')), [watch.channels]);
  const byHandle = useMemo(() => new Map(nodes.map((n) => [n.c.handle, n])), [nodes]);
  const edges = useMemo(
    () =>
      watch.links
        .map((l) => ({ l, a: byHandle.get(l.from), b: byHandle.get(l.to) }))
        .filter((e): e is { l: WatchlistResponse['links'][number]; a: NodePos; b: NodePos } => !!e.a && !!e.b),
    [watch.links, byHandle],
  );
  const labelled = useMemo(
    () => new Set([...nodes].filter((n) => n.c.status !== 'CANDIDATE').sort((a, b) => b.c.flaggedSeen - a.c.flaggedSeen).slice(0, 6).map((n) => n.c.key)),
    [nodes],
  );
  const focus = hover?.key ?? selected;
  const focusHandle = nodes.find((n) => n.c.key === focus)?.c.handle;
  const hovered = hover ? nodes.find((n) => n.c.key === hover.key) : null;

  const move = (e: React.MouseEvent, key: string) => {
    const box = wrap.current?.getBoundingClientRect();
    if (box) setHover({ key, x: e.clientX - box.left, y: e.clientY - box.top });
  };

  if (!nodes.length) {
    return (
      <div className="flex h-64 items-center justify-center rounded-2xl border border-dashed border-white/10 text-sm text-slate-500">
        No channels yet. Import a list or a dataset to light up the map.
      </div>
    );
  }

  return (
    <div ref={wrap} className="relative">
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="mx-auto block w-full max-w-[620px] select-none"
        role="img"
        aria-label={`Channel map: ${nodes.length} channels, ${edges.length} mention links. Inner ring = seed channels, outer rings = channels discovered through mentions.`}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <radialGradient id="cst-core" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#00E5FF" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#00E5FF" stopOpacity="0" />
          </radialGradient>
          <filter id="cst-glow" x="-100%" y="-100%" width="300%" height="300%">
            <feGaussianBlur stdDeviation="3.2" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <circle cx={CX} cy={CX} r={RINGS[0] - 20} fill="url(#cst-core)" />
        {RINGS.map((r, i) =>
          nodes.some((n) => n.ring === i) ? (
            <g key={r}>
              <circle cx={CX} cy={CX} r={r} fill="none" stroke="#ffffff" strokeOpacity={0.05} strokeDasharray={i ? '2 6' : undefined} />
              <text x={CX + r * 0.71 + 4} y={CX + r * 0.71 + 12} className="fill-slate-600 font-mono" fontSize="8.5" letterSpacing="2">
                {['SEEDS', 'HOP 1', 'HOP 2'][i]}
              </text>
            </g>
          ) : null,
        )}
        <text x={CX} y={CX + 4} textAnchor="middle" className="fill-cyan-300/70 font-mono" fontSize="10" letterSpacing="3">
          PRAHARI
        </text>

        {edges.map(({ l, a, b }, i) => {
          const on = focusHandle && (l.from === focusHandle || l.to === focusHandle);
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          const qx = CX + (mx - CX) * 0.55;
          const qy = CX + (my - CX) * 0.55;
          return (
            <path
              key={i}
              d={`M${a.x},${a.y} Q${qx},${qy} ${b.x},${b.y}`}
              fill="none"
              stroke={on ? '#00E5FF' : l.flaggedPosts ? '#F43F5E' : '#94A3B8'}
              strokeOpacity={on ? 0.9 : focus ? 0.06 : l.flaggedPosts ? 0.32 : 0.14}
              strokeWidth={on ? 1.4 : 0.9}
              strokeDasharray={KIND_DASH[l.kind]}
            />
          );
        })}

        {nodes.map((n) => {
          const { c } = n;
          const share = flaggedShare(c);
          const color = c.status === 'UNREACHABLE' || c.status === 'PAUSED' ? '#475569' : riskColor(share);
          const candidate = c.status === 'CANDIDATE';
          const isFocus = focus === c.key;
          const dim = !!focus && !isFocus && !(focusHandle && (c.discoveredFrom === focusHandle || c.handle === focusHandle));
          const showLabel = isFocus || labelled.has(c.key);
          const right = Math.cos(n.angle) >= 0;
          // labels point away from the centre so they do not cover the ring
          const lx = n.x + Math.cos(n.angle) * (n.r + 5);
          const ly = n.y + Math.sin(n.angle) * (n.r + 5) + 3;
          return (
            <g
              key={c.key}
              role="button"
              tabIndex={candidate ? -1 : 0}
              aria-label={`${c.handle}: ${STATUS_TEXT[c.status] ?? c.status}, ${c.postsSeen} posts, ${c.flaggedSeen} flagged`}
              className="cursor-pointer focus:outline-none"
              opacity={dim ? 0.25 : 1}
              onMouseMove={(e) => move(e, c.key)}
              onFocus={() => setHover({ key: c.key, x: (n.x / SIZE) * (wrap.current?.clientWidth ?? SIZE), y: (n.y / SIZE) * (wrap.current?.clientWidth ?? SIZE) })}
              onBlur={() => setHover(null)}
              onClick={() => onSelect(c.key)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(c.key);
                }
              }}
            >
              <circle cx={n.x} cy={n.y} r={n.r + 6} fill="transparent" />
              {candidate ? (
                <circle cx={n.x} cy={n.y} r={Math.max(n.r, 3)} fill="none" stroke="#F59E0B" strokeOpacity={0.7} strokeWidth={1} strokeDasharray="2 2" />
              ) : (
                <circle cx={n.x} cy={n.y} r={n.r} fill={color} fillOpacity={0.9} filter={share > 0.05 || isFocus ? 'url(#cst-glow)' : undefined} />
              )}
              {c.live && c.status === 'ACTIVE' && <circle cx={n.x} cy={n.y} r={n.r + 2.5} fill="none" stroke="#00E5FF" strokeOpacity={0.35} />}
              {isFocus && <circle cx={n.x} cy={n.y} r={n.r + 5} fill="none" stroke="#ffffff" strokeOpacity={0.8} strokeWidth={1.2} />}
              {!reduced && pulsing.has(c.key) && (
                <circle key={`pulse-${pulseRound}`} cx={n.x} cy={n.y} r={n.r} fill="none" stroke="#34D399" strokeWidth={2}>
                  <animate attributeName="r" from={n.r} to={n.r + 22} dur="1.4s" repeatCount="1" fill="freeze" />
                  <animate attributeName="stroke-opacity" from="0.9" to="0" dur="1.4s" repeatCount="1" fill="freeze" />
                </circle>
              )}
              {showLabel && (
                <text
                  x={lx}
                  y={ly}
                  textAnchor={right ? 'start' : 'end'}
                  className="font-mono"
                  fontSize="9.5"
                  fill={isFocus ? '#ffffff' : '#94A3B8'}
                  paintOrder="stroke"
                  stroke="#070A10"
                  strokeWidth={3}
                >
                  {(c.title || c.handle).length > 22 ? `${(c.title || c.handle).slice(0, 21)}…` : c.title || c.handle}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {hovered && hover && (
        <div
          className="pointer-events-none absolute z-10 w-60 rounded-xl border border-white/10 bg-[#070A10]/95 p-2.5 text-[11px] shadow-2xl backdrop-blur"
          style={{
            left: Math.min(Math.max(hover.x + 14, 4), (wrap.current?.clientWidth ?? 600) - 244),
            top: Math.max(hover.y - 10, 4),
          }}
          role="tooltip"
        >
          <div className="truncate font-mono text-cyan-300">{hovered.c.handle}</div>
          {hovered.c.title && <div className="truncate text-slate-300">{hovered.c.title}</div>}
          <div className="mt-1 grid grid-cols-2 gap-x-2 font-mono text-[10px] text-slate-400">
            <span>{STATUS_TEXT[hovered.c.status] ?? hovered.c.status}{hovered.c.live && hovered.c.status === 'ACTIVE' ? ' · live' : ''}</span>
            <span>{hovered.c.subscribers != null ? `${hovered.c.subscribers.toLocaleString('en-IN')} subs` : `${hovered.c.postsSeen} posts`}</span>
            <span className={hovered.c.flaggedSeen ? 'text-rose-300' : ''}>{hovered.c.flaggedSeen} flagged</span>
            <span>read {ago(hovered.c.lastScannedAt)}</span>
          </div>
          {hovered.c.discoveredFrom && <div className="mt-1 truncate text-[10px] text-slate-500">found via {hovered.c.discoveredFrom}</div>}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[10px] text-slate-500" aria-hidden>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-10 rounded-full" style={{ background: 'linear-gradient(90deg,#00E5FF,#F43F5E)' }} /> clean → flagged
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full border border-dashed border-amber-400" /> to review
        </span>
        {Object.entries(KIND_LABEL).map(([k, v]) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <svg width="22" height="6"><line x1="0" y1="3" x2="22" y2="3" stroke="#94A3B8" strokeDasharray={KIND_DASH[k]} /></svg>
            {v}
          </span>
        ))}
        <span>size = posts</span>
      </div>
      <p className="sr-only">{RING_NAMES.join(', ')}</p>
    </div>
  );
};
