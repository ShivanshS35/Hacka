import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownUp, ExternalLink, Pause, Play, Radio, RefreshCw, Search, Trash2 } from 'lucide-react';
import type { WatchChannel } from '../../services/api';
import { STATUS_TEXT, ago, flaggedShare, input, label, riskColor } from './shared';

type Sort = 'flagged' | 'read' | 'name';
type Filter = 'ALL' | 'LIVE' | 'UNREACHABLE' | 'PAUSED';

const DOT: Record<string, string> = { ACTIVE: 'bg-emerald-400', PAUSED: 'bg-slate-500', UNREACHABLE: 'bg-rose-400' };

/** Tracked channels as compact rows: search, sort, filter; row actions show on hover or keyboard focus. */
export const ChannelTable: React.FC<{
  channels: WatchChannel[];
  selected: string | null;
  busy: string | null;
  canManage: boolean;
  rankHint?: string;
  onSelect: (key: string) => void;
  onScan: (c: WatchChannel) => void;
  onLive: (c: WatchChannel, live: boolean) => void;
  onStatus: (c: WatchChannel, status: 'ACTIVE' | 'PAUSED' | 'REMOVED') => void;
}> = ({ channels, selected, busy, canManage, rankHint, onSelect, onScan, onLive, onStatus }) => {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('flagged');
  const [filter, setFilter] = useState<Filter>('ALL');
  const rowRefs = useRef(new Map<string, HTMLLIElement>());

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return channels
      .filter((c) => filter === 'ALL' || (filter === 'LIVE' ? c.live && c.status === 'ACTIVE' : c.status === filter))
      .filter((c) => !needle || `${c.handle} ${c.title ?? ''} ${c.displayName ?? ''}`.toLowerCase().includes(needle))
      .sort((a, b) =>
        sort === 'flagged'
          ? b.flaggedSeen - a.flaggedSeen || b.postsSeen - a.postsSeen
          : sort === 'read'
            ? (b.lastScannedAt ?? '').localeCompare(a.lastScannedAt ?? '')
            : a.handle.localeCompare(b.handle),
      );
  }, [channels, q, sort, filter]);

  useEffect(() => {
    if (selected) rowRefs.current.get(selected)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);

  const counts = {
    ALL: channels.length,
    LIVE: channels.filter((c) => c.live && c.status === 'ACTIVE').length,
    UNREACHABLE: channels.filter((c) => c.status === 'UNREACHABLE').length,
    PAUSED: channels.filter((c) => c.status === 'PAUSED').length,
  };
  const nextSort: Record<Sort, Sort> = { flagged: 'read', read: 'name', name: 'flagged' };

  return (
    <section className="rounded-2xl border border-white/[0.07] bg-[#0C101A]" aria-label="Tracked channels">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.05] p-3">
        <span className={label}>Channels</span>
        <div className="flex gap-1">
          {(Object.keys(counts) as Filter[]).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              aria-pressed={filter === f}
              className={`rounded-full px-2 py-0.5 font-mono text-[10px] focus-visible:ring-2 focus-visible:ring-cyan-400/60 ${
                filter === f ? 'bg-cyan-400/15 text-cyan-200' : 'text-slate-500 hover:text-slate-200'
              }`}
            >
              {f.toLowerCase()} {counts[f]}
            </button>
          ))}
        </div>
        <div className="relative ml-auto">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-600" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="search" aria-label="Search channels" className={`${input} w-36 py-1 pl-6`} />
        </div>
        <button
          onClick={() => setSort(nextSort[sort])}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 font-mono text-[10px] text-slate-400 hover:text-white focus-visible:ring-2 focus-visible:ring-cyan-400/60"
          aria-label={`Sorted by ${sort}; change sort`}
        >
          <ArrowDownUp className="h-3 w-3" aria-hidden /> {sort === 'flagged' ? 'most flagged' : sort === 'read' ? 'last read' : 'name'}
        </button>
      </div>

      <div className="hidden grid-cols-[1fr_56px_64px_84px] gap-2 px-4 pt-2 font-mono text-[9px] uppercase tracking-[0.18em] text-slate-600 sm:grid" aria-hidden>
        <span>channel</span>
        <span className="text-right">posts</span>
        <span className="text-right">flagged</span>
        <span className="text-right">last read</span>
      </div>
      <ul className="max-h-[420px] overflow-y-auto px-2 pb-2">
        {rows.map((c) => {
          const isSel = selected === c.key;
          const share = flaggedShare(c);
          return (
            <li
              key={c.key}
              ref={(el) => {
                if (el) rowRefs.current.set(c.key, el);
                else rowRefs.current.delete(c.key);
              }}
              className={`group relative grid grid-cols-[1fr_auto] items-center gap-2 rounded-lg px-2 py-1.5 sm:grid-cols-[1fr_56px_64px_84px] ${
                isSel ? 'bg-cyan-400/[0.08] ring-1 ring-cyan-400/40' : 'hover:bg-white/[0.03]'
              }`}
            >
              <button onClick={() => onSelect(c.key)} className="flex min-w-0 items-center gap-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 rounded">
                <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[c.status] ?? 'bg-slate-500'}`} aria-hidden />
                <span className="sr-only">{STATUS_TEXT[c.status] ?? c.status}{c.live ? ', read live' : ''}.</span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate font-mono text-xs text-slate-100">{c.handle}</span>
                    {c.live && c.status === 'ACTIVE' && (
                      <span className="inline-flex items-center gap-0.5 font-mono text-[9px] text-cyan-300" title="Read live">
                        <Radio className="h-2.5 w-2.5" aria-hidden /> live
                      </span>
                    )}
                    {c.profile?.scam && <span className="rounded bg-rose-500/20 px-1 font-mono text-[9px] text-rose-200">SCAM</span>}
                  </span>
                  <span className="block truncate text-[10px] text-slate-500">
                    {c.title ?? (c.discoveredFrom ? `via ${c.discoveredFrom}` : c.source.toLowerCase())}
                    {c.subscribers != null && ` · ${c.subscribers.toLocaleString('en-IN')} subs`}
                    {c.status === 'UNREACHABLE' && ' · unreachable'}
                  </span>
                </span>
              </button>
              <span className="hidden text-right font-mono text-xs tabular-nums text-slate-400 sm:block">{c.postsSeen}</span>
              <span className="text-right font-mono text-xs tabular-nums" style={{ color: c.flaggedSeen ? riskColor(Math.max(share, 0.35)) : '#475569' }}>
                {c.flaggedSeen}
                <span className="sr-only"> flagged</span>
              </span>
              <span className="hidden text-right font-mono text-[10px] text-slate-500 sm:block" title={c.lastResult ?? ''}>
                {c.lastScannedAt ? ago(c.lastScannedAt) : c.live ? 'pending' : '—'}
              </span>

              <div className="pointer-events-none absolute right-2 top-1/2 flex -translate-y-1/2 gap-1 rounded-lg bg-[#0C101A] pl-2 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                {c.url && (
                  <a href={c.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${c.handle} on Telegram`} className="rounded p-1 text-slate-400 hover:text-white focus-visible:ring-2 focus-visible:ring-cyan-400/60">
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                {c.live && c.status === 'ACTIVE' && (
                  <button onClick={() => onScan(c)} disabled={!!busy} aria-label={`Read ${c.handle} now`} className="rounded p-1 text-slate-400 hover:text-white focus-visible:ring-2 focus-visible:ring-cyan-400/60 disabled:opacity-30">
                    <RefreshCw className={`h-3.5 w-3.5 ${busy === `scan:${c.handle}` ? 'animate-spin' : ''}`} />
                  </button>
                )}
                {c.hasUsername && c.status === 'ACTIVE' && (
                  <button
                    onClick={() => onLive(c, !c.live)}
                    disabled={!!busy || !canManage}
                    title={rankHint ?? (c.live ? 'Stop reading live' : 'Read live')}
                    aria-label={c.live ? `Stop reading ${c.handle} live` : `Read ${c.handle} live`}
                    className={`rounded px-1.5 py-0.5 font-mono text-[9px] focus-visible:ring-2 focus-visible:ring-cyan-400/60 disabled:opacity-30 ${c.live ? 'text-slate-400 hover:text-white' : 'text-cyan-300 hover:bg-cyan-400/10'}`}
                  >
                    {c.live ? 'LIVE OFF' : 'GO LIVE'}
                  </button>
                )}
                {c.status === 'ACTIVE' ? (
                  <button onClick={() => onStatus(c, 'PAUSED')} disabled={!!busy} aria-label={`Pause ${c.handle}`} className="rounded p-1 text-slate-400 hover:text-white focus-visible:ring-2 focus-visible:ring-cyan-400/60 disabled:opacity-30">
                    <Pause className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <button onClick={() => onStatus(c, 'ACTIVE')} disabled={!!busy} aria-label={`Track ${c.handle} again`} className="rounded p-1 text-slate-400 hover:text-white focus-visible:ring-2 focus-visible:ring-cyan-400/60 disabled:opacity-30">
                    <Play className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  onClick={() => onStatus(c, 'REMOVED')}
                  disabled={!!busy || !canManage}
                  title={rankHint ?? 'Stop tracking'}
                  aria-label={`Stop tracking ${c.handle}`}
                  className="rounded p-1 text-slate-500 hover:text-rose-300 focus-visible:ring-2 focus-visible:ring-rose-400/60 disabled:opacity-30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </li>
          );
        })}
        {rows.length === 0 && <li className="px-2 py-6 text-center text-xs text-slate-500">{channels.length ? 'No channel matches.' : 'Nothing tracked yet.'}</li>}
      </ul>
    </section>
  );
};
