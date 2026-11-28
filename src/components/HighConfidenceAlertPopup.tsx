import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { FolderSearch, MapPin, X } from 'lucide-react';
import type { InterceptPost } from '../types';
import { sound } from '../utils/audio';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';

/** Strictly above this confidence a new intercept pops up (0.85 itself does not). */
export const HIGH_CONFIDENCE_THRESHOLD = 0.85;
const MAX_VISIBLE = 3;
const AUTO_DISMISS_MS = 8000;

// ---------------------------------------------------------------- tiny bus: the shell reports every new post
type Listener = (post: InterceptPost) => void;
const listeners = new Set<Listener>();

/** Called by the dashboard shell for every newly arrived intercept (stream, simulator or upload). */
export function reportNewIntercept(post: InterceptPost): void {
  if (!(post.confidence > HIGH_CONFIDENCE_THRESHOLD)) return;
  listeners.forEach((l) => l(post));
}

const CATEGORY_STYLE: Record<string, string> = {
  DRUGS: 'border-cyan-400/50 text-cyan-200 bg-cyan-400/10',
  ARMS: 'border-rose-400/50 text-rose-200 bg-rose-400/10',
  DOCUMENTS: 'border-violet-400/50 text-violet-200 bg-violet-400/10',
  FINANCIAL: 'border-amber-400/50 text-amber-200 bg-amber-400/10',
};

/** The most useful identifier to show: UPI, then phone, wallet, bank account, handle. */
function topIdentifier(post: InterceptPost): { kind: string; value: string } | null {
  const e = post.entities;
  if (!e) return null;
  if (e.upis?.[0]) return { kind: 'UPI', value: e.upis[0] };
  if (e.phones?.[0]) return { kind: 'PHONE', value: e.phones[0] };
  if (e.wallets?.[0]) return { kind: 'WALLET', value: e.wallets[0] };
  if (e.bankAccounts?.[0]) return { kind: 'A/C', value: e.bankAccounts[0] };
  if (e.handles?.[0]) return { kind: 'HANDLE', value: e.handles[0] };
  return null;
}

/** One card: auto-dismisses after 8 s, paused while the pointer or keyboard focus is on it. */
const AlertCard: React.FC<{
  post: InterceptPost;
  reduced: boolean;
  onClose: () => void;
  onOpenDossier: () => void;
  onViewMap: () => void;
}> = ({ post, reduced, onClose, onOpenDossier, onViewMap }) => {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(AUTO_DISMISS_MS);
  const startedAt = useRef(Date.now());
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Count down only while not paused; pausing keeps the time already used.
  useEffect(() => {
    if (paused) return;
    startedAt.current = Date.now();
    const t = setTimeout(() => closeRef.current(), remaining.current);
    return () => {
      clearTimeout(t);
      remaining.current = Math.max(remaining.current - (Date.now() - startedAt.current), 0);
    };
  }, [paused]);

  const pct = Math.round(post.confidence * 100);
  const id = topIdentifier(post);
  const category = post.categories?.[0];

  return (
    <motion.article
      layout={!reduced}
      initial={reduced ? false : { opacity: 0, x: 48, scale: 0.98 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, x: 48, transition: { duration: 0.2 } }}
      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      role="alert"
      aria-label={`High-confidence alert, ${pct} percent, ${category ?? 'flagged'} in ${post.districtName}`}
      className="pointer-events-auto relative overflow-hidden rounded-xl border border-rose-500/40 bg-[#0C101A]/95 p-3 shadow-[0_12px_40px_rgba(0,0,0,0.55),0_0_24px_rgba(244,63,94,0.12)] backdrop-blur-md"
    >
      <div className="flex items-center gap-2">
        <span className="relative flex h-2 w-2" aria-hidden>
          {!reduced && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />}
          <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" />
        </span>
        <span className="font-mono text-[10px] font-bold tracking-[0.14em] text-rose-200">HIGH-CONFIDENCE ALERT (&gt;85%)</span>
        <span className="ml-auto font-mono text-sm font-bold tabular-nums text-white">{pct}%</span>
        <button
          onClick={onClose}
          aria-label="Dismiss alert"
          className="rounded p-0.5 text-slate-400 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/70"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
        {category && (
          <span className={`rounded border px-1.5 py-px font-mono text-[10px] font-semibold ${CATEGORY_STYLE[category] ?? 'border-white/15 text-slate-200'}`}>{category}</span>
        )}
        <span className="max-w-[45%] truncate font-mono text-cyan-300">{post.channel}</span>
        <span className="text-slate-500">·</span>
        <span className="truncate text-slate-300">{post.districtName}</span>
        {post.sourceType === 'SYNTHETIC_DEMO' && <span className="font-mono text-[9px] text-amber-300/80">DEMO</span>}
      </div>

      <p className="mt-1.5 line-clamp-2 text-[12px] leading-snug text-slate-300">{post.rawText}</p>

      {id && (
        <div className="mt-2 inline-flex max-w-full items-center gap-1 rounded-md border border-white/10 bg-black/30 px-1.5 py-0.5 font-mono text-[10px]">
          <span className="text-slate-500">{id.kind}</span>
          <span className="truncate text-amber-200">{id.value}</span>
        </div>
      )}

      <div className="mt-2.5 grid grid-cols-2 gap-1.5">
        <button
          onClick={onOpenDossier}
          className="flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-500/15 py-1.5 font-mono text-[10px] font-semibold tracking-wider text-rose-100 hover:bg-rose-500/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/70"
        >
          <FolderSearch className="h-3.5 w-3.5" aria-hidden /> OPEN DOSSIER
        </button>
        <button
          onClick={onViewMap}
          className="flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] py-1.5 font-mono text-[10px] font-semibold tracking-wider text-slate-200 hover:bg-white/[0.08] focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/70"
        >
          <MapPin className="h-3.5 w-3.5" aria-hidden /> VIEW ON MAP
        </button>
      </div>

      {/* time left before auto-dismiss (frozen while paused) */}
      {!reduced && (
        <div
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-[2px] origin-left bg-rose-400/60"
          style={{ animation: `prahari-alert-countdown ${AUTO_DISMISS_MS}ms linear forwards`, animationPlayState: paused ? 'paused' : 'running' }}
        />
      )}
    </motion.article>
  );
};

/**
 * Side stack of high-confidence alerts (> 85%), shown on every dashboard tab.
 * Deduplicated by post id, at most 3 at a time (oldest dropped), one radar ping per batch of arrivals.
 */
export const HighConfidenceAlertPopup: React.FC<{
  onOpenDossier: (post: InterceptPost) => void;
  onViewMap: (post: InterceptPost) => void;
}> = ({ onOpenDossier, onViewMap }) => {
  const reduced = usePrefersReducedMotion();
  const [alerts, setAlerts] = useState<InterceptPost[]>([]);
  const seen = useRef(new Set<string>());
  const pending = useRef<InterceptPost[]>([]);
  const flushTimer = useRef<number | null>(null);

  useEffect(() => {
    const onPost: Listener = (post) => {
      if (seen.current.has(post.id)) return;
      seen.current.add(post.id);
      pending.current.push(post);
      if (flushTimer.current !== null) return;
      // collect posts that arrive together (e.g. a file import) and show the most confident ones
      flushTimer.current = window.setTimeout(() => {
        flushTimer.current = null;
        const batch = pending.current.sort((a, b) => b.confidence - a.confidence).slice(0, MAX_VISIBLE);
        pending.current = [];
        if (!batch.length) return;
        sound.playRadarPing(); // silent when the global mute is on
        setAlerts((prev) => [...batch.reverse(), ...prev].slice(0, MAX_VISIBLE));
      }, 150);
    };
    listeners.add(onPost);
    return () => {
      listeners.delete(onPost);
      if (flushTimer.current !== null) window.clearTimeout(flushTimer.current);
    };
  }, []);

  const close = useCallback((id: string) => setAlerts((prev) => prev.filter((p) => p.id !== id)), []);

  return (
    <div className="pointer-events-none fixed right-4 top-20 z-40 flex w-[min(360px,calc(100vw-32px))] flex-col gap-2" aria-live="polite">
      <AnimatePresence initial={false}>
        {alerts.map((post) => (
          <AlertCard
            key={post.id}
            post={post}
            reduced={reduced}
            onClose={() => close(post.id)}
            onOpenDossier={() => {
              sound.playClick();
              close(post.id);
              onOpenDossier(post);
            }}
            onViewMap={() => {
              sound.playClick();
              close(post.id);
              onViewMap(post);
            }}
          />
        ))}
      </AnimatePresence>
    </div>
  );
};
