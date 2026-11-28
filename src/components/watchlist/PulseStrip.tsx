import React, { useEffect, useState } from 'react';
import type { WatchlistResponse } from '../../services/api';
import { useCountUp } from './shared';

/** Four headline numbers, the collector badge and a countdown line to the next scan. */
export const PulseStrip: React.FC<{ watch: WatchlistResponse | null; reduced: boolean }> = ({ watch, reduced }) => {
  const tracked = useCountUp(watch?.counts.ACTIVE ?? 0, reduced);
  const live = useCountUp(watch?.counts.LIVE ?? 0, reduced);
  const review = useCountUp(watch?.counts.CANDIDATE ?? 0, reduced);
  const fresh = useCountUp(watch?.scanner.lastCycle?.newPosts ?? 0, reduced);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const api = watch?.scanner.collector === 'telegram_api';
  const intervalMs = (watch?.scanner.intervalMinutes ?? 15) * 60_000;
  const last = watch?.scanner.lastCycle?.finishedAt ? new Date(watch.scanner.lastCycle.finishedAt).getTime() : null;
  const running = !!watch?.scanner.backgroundScanner;
  const progress = running && last ? Math.min((now - last) / intervalMs, 1) : 0;
  const remaining = running && last ? Math.max(0, Math.round((last + intervalMs - now) / 60_000)) : null;

  const stats: { label: string; value: number; tone: string; hint: string }[] = [
    { label: 'Tracked', value: tracked, tone: 'text-white', hint: 'Channels PRAHARI is following' },
    { label: 'Read live', value: live, tone: 'text-cyan-300', hint: 'Re-read automatically every few minutes' },
    { label: 'To review', value: review, tone: review ? 'text-amber-300' : 'text-slate-400', hint: 'Mentioned channels waiting for a decision' },
    { label: 'New posts', value: fresh, tone: fresh ? 'text-emerald-300' : 'text-slate-400', hint: 'Collected in the last scan' },
  ];

  return (
    <section className="relative overflow-hidden rounded-2xl border border-white/[0.07] bg-[#0C101A]" aria-label="Watchlist summary">
      <div className="grid grid-cols-2 gap-px bg-white/[0.04] sm:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="bg-[#0C101A] px-4 py-3" title={s.hint}>
            <div className={`font-mono text-3xl font-semibold tabular-nums leading-none ${s.tone}`}>{s.value.toLocaleString('en-IN')}</div>
            <div className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.2em] text-slate-500">{s.label}</div>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-white/[0.05] px-4 py-1.5 font-mono text-[10px] text-slate-500">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 ${
            api ? 'border-emerald-500/40 text-emerald-300' : 'border-amber-500/40 text-amber-300'
          }`}
          title={api ? 'Official Telegram API: profile, full history, views, forwards, replies, authors' : 'Public t.me/s web preview: latest ~20 posts per channel'}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${api ? 'bg-emerald-400' : 'bg-amber-400'}`} aria-hidden />
          {api ? 'TELEGRAM API' : 'WEB PREVIEW'}
        </span>
        <span>
          {!running ? 'auto-scan off · use Scan now' : remaining === null ? 'first scan pending' : remaining === 0 ? 'scanning soon' : `next scan in ${remaining} min`}
        </span>
      </div>
      {running && (
        <div className="absolute inset-x-0 bottom-0 h-[2px] bg-white/[0.04]" aria-hidden>
          <div className="h-full bg-cyan-400/70 transition-[width] duration-1000 ease-linear" style={{ width: `${progress * 100}%` }} />
        </div>
      )}
    </section>
  );
};
