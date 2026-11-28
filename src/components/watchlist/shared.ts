import { useEffect, useRef, useState } from 'react';
import type { WatchChannel } from '../../services/api';

/** Shared look for the Watchlist page. */
export const C = {
  bg: '#070A10',
  surface: '#0C101A',
  cyan: '#00E5FF',
  amber: '#F59E0B',
  rose: '#F43F5E',
  emerald: '#34D399',
  slate: '#64748B',
};

export const card = 'rounded-2xl border border-white/[0.07] bg-[#0C101A]';
export const label = 'font-mono text-[10px] tracking-[0.18em] text-slate-500 uppercase';
export const iconBtn =
  'inline-flex items-center justify-center gap-1 rounded-md border border-white/10 px-2 py-1 font-mono text-[10px] tracking-wider text-slate-300 transition-colors hover:border-cyan-400/50 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/70 disabled:cursor-not-allowed disabled:opacity-40';
export const input =
  'rounded-md border border-white/10 bg-[#070A10] px-2.5 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-cyan-400/50 focus:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400/40';

export const KIND_LABEL: Record<string, string> = {
  TME_LINK: 't.me link',
  HANDLE: '@mention',
  FORWARDED_FROM: 'forward',
  ABOUT_LINK: 'link in bio',
};
/** SVG dash pattern per mention kind (so the kind is visible without colour). */
export const KIND_DASH: Record<string, string> = { TME_LINK: '', HANDLE: '2 3', FORWARDED_FROM: '7 3', ABOUT_LINK: '1 4' };

export const STATUS_TEXT: Record<string, string> = {
  ACTIVE: 'Tracked',
  CANDIDATE: 'To review',
  PAUSED: 'Paused',
  UNREACHABLE: 'Unreachable',
};

/** Share of a channel's posts that were flagged, 0..1. */
export function flaggedShare(c: WatchChannel): number {
  return c.postsSeen ? Math.min(c.flaggedSeen / c.postsSeen, 1) : 0;
}

/** Cyan (clean) -> rose (mostly flagged), as an rgb() string. */
export function riskColor(share: number): string {
  const a = [0, 229, 255];
  const b = [244, 63, 94];
  const t = Math.max(0, Math.min(1, share));
  const mix = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `rgb(${mix[0]}, ${mix[1]}, ${mix[2]})`;
}

/** "3 min ago" style relative time. */
export function ago(iso?: string | null): string {
  if (!iso) return 'never';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

/** Animates a number from its previous value to `value` (instant when reduced motion is on). */
export function useCountUp(value: number, reduced: boolean, ms = 700): number {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (reduced || from.current === value) {
      from.current = value;
      setShown(value);
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min((t - start) / ms, 1);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(Math.round(a + (value - a) * eased));
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced, ms]);
  return shown;
}
