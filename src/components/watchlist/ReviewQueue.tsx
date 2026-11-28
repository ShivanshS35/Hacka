import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, ExternalLink, X } from 'lucide-react';
import { prahariApi, type WatchChannel } from '../../services/api';
import type { InterceptPost } from '../../types';
import { KIND_LABEL, label } from './shared';

/**
 * One channel at a time: who mentioned it, the post that did, and a decision.
 * Keys: T = track, X = dismiss, J / K = next / previous (ignored while typing in a field).
 */
export const ReviewQueue: React.FC<{
  candidates: WatchChannel[];
  links: { from: string; to: string; kind: string }[];
  canManage: boolean;
  busy: boolean;
  rankHint?: string;
  onTrack: (c: WatchChannel) => void;
  onDismiss: (c: WatchChannel) => void;
  onTrackAll: () => void;
  onOpenPost: (postId: string) => void;
}> = ({ candidates, links, canManage, busy, rankHint, onTrack, onDismiss, onTrackAll, onOpenPost }) => {
  const [i, setI] = useState(0);
  const [post, setPost] = useState<InterceptPost | null>(null);
  const idx = Math.min(i, Math.max(candidates.length - 1, 0));
  const c = candidates[idx];
  const kind = useMemo(() => (c ? links.find((l) => l.to === c.handle && l.from === c.discoveredFrom)?.kind : undefined), [c, links]);

  useEffect(() => {
    setPost(null);
    if (c?.discoveredPostId) {
      let alive = true;
      prahariApi.getPost(c.discoveredPostId).then((p) => alive && setPost(p));
      return () => {
        alive = false;
      };
    }
  }, [c?.discoveredPostId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (!c || busy || e.metaKey || e.ctrlKey || e.altKey || (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const k = e.key.toLowerCase();
      if (k === 'j') setI((v) => Math.min(v + 1, candidates.length - 1));
      else if (k === 'k') setI((v) => Math.max(v - 1, 0));
      else if (k === 't') onTrack(c);
      else if (k === 'x' && canManage) onDismiss(c);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [c, busy, canManage, candidates.length, onTrack, onDismiss]);

  if (!c) return null;

  return (
    <section className="rounded-2xl border border-amber-500/25 bg-gradient-to-b from-amber-500/[0.06] to-transparent p-4" aria-label="Channels waiting for review">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className={label}>Needs a decision</span>
        <span className="font-mono text-[11px] text-amber-200">
          {idx + 1} / {candidates.length}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button aria-label="Previous channel (K)" onClick={() => setI(Math.max(idx - 1, 0))} disabled={idx === 0} className="rounded p-1 text-slate-400 hover:text-white focus-visible:ring-2 focus-visible:ring-amber-400/70 disabled:opacity-30">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button aria-label="Next channel (J)" onClick={() => setI(Math.min(idx + 1, candidates.length - 1))} disabled={idx >= candidates.length - 1} className="rounded p-1 text-slate-400 hover:text-white focus-visible:ring-2 focus-visible:ring-amber-400/70 disabled:opacity-30">
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            onClick={onTrackAll}
            disabled={busy || !canManage}
            title={rankHint ?? `Track all ${candidates.length} channels waiting for review`}
            className="ml-1 rounded-md border border-emerald-500/50 bg-emerald-500/10 px-2.5 py-1 font-mono text-[10px] tracking-wider text-emerald-200 hover:bg-emerald-500/20 focus-visible:ring-2 focus-visible:ring-emerald-400/70 disabled:cursor-not-allowed disabled:opacity-40"
          >
            TRACK ALL {candidates.length}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-baseline gap-x-2">
        {c.url ? (
          <a href={c.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-mono text-xl text-white hover:text-cyan-300">
            {c.handle} <ExternalLink className="h-3.5 w-3.5 opacity-50" aria-hidden />
          </a>
        ) : (
          <span className="font-mono text-xl text-white">{c.handle}</span>
        )}
        <span className="text-xs text-slate-400">
          mentioned by <span className="text-cyan-300">{c.discoveredFrom ?? 'unknown'}</span>
          {kind ? ` · ${KIND_LABEL[kind] ?? kind}` : ''}
        </span>
      </div>

      <blockquote className="mt-3 min-h-[3rem] rounded-xl border-l-2 border-amber-400/50 bg-black/30 px-3 py-2 text-[13px] leading-relaxed text-slate-300">
        {post ? (
          <>
            <span className="line-clamp-3">{post.rawText}</span>
            <button className="mt-1 block font-mono text-[10px] text-cyan-400/80 hover:underline" onClick={() => onOpenPost(post.id)}>
              open post {post.id} →
            </button>
          </>
        ) : c.discoveredPostId ? (
          <span className="text-slate-500">Loading the post that mentioned it…</span>
        ) : (
          <span className="text-slate-500">{c.reason || 'No post recorded.'}</span>
        )}
      </blockquote>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          onClick={() => onTrack(c)}
          disabled={busy}
          className="flex items-center justify-center gap-2 rounded-xl border border-emerald-500/50 bg-emerald-500/15 py-2.5 font-mono text-sm tracking-widest text-emerald-100 hover:bg-emerald-500/25 focus-visible:ring-2 focus-visible:ring-emerald-400/70 disabled:opacity-40"
        >
          <Check className="h-4 w-4" aria-hidden /> TRACK <kbd className="ml-1 rounded border border-emerald-400/40 px-1 text-[10px]">T</kbd>
        </button>
        <button
          onClick={() => onDismiss(c)}
          disabled={busy || !canManage}
          title={canManage ? 'Not relevant: stop suggesting it' : rankHint}
          className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] py-2.5 font-mono text-sm tracking-widest text-slate-300 hover:bg-white/[0.07] focus-visible:ring-2 focus-visible:ring-slate-400/70 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <X className="h-4 w-4" aria-hidden /> DISMISS <kbd className="ml-1 rounded border border-white/20 px-1 text-[10px]">X</kbd>
        </button>
      </div>
      <p className="mt-2 text-center font-mono text-[10px] text-slate-600">J / K to move · decisions are written to the audit log</p>
    </section>
  );
};
