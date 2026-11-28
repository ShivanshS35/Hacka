import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Radio, Search, XCircle } from 'lucide-react';
import { prahariApi, type BatchScanStart, type ScanProgressEvent } from '../services/api';
import { sound } from '../utils/audio';

export const MAX_BATCH_CHANNELS = 50;

const HANDLE = /^[a-z][a-z0-9_]{3,31}$/i;

/**
 * Preview of what the server will accept (the server parses again and is the authority):
 * public @usernames vs private invites / numeric IDs vs lines that are not channels.
 */
export function previewChannelList(text: string): { publicHandles: string[]; privateLinks: string[]; invalid: string[] } {
  const publicHandles: string[] = [];
  const privateLinks: string[] = [];
  const invalid: string[] = [];
  for (const raw of text.split(/[\n,;]+/)) {
    const line = raw.split('#')[0].trim();
    if (!line) continue;
    if (/(?:t|telegram)\.me\/(?:\+|joinchat\/|c\/)/i.test(line) || /(?:t|telegram)\.me\/(?:s\/)?-?\d{5,}/i.test(line) || /^-?100\d{6,}$/.test(line)) {
      privateLinks.push(line);
      continue;
    }
    const m = line.match(/(?:t|telegram)\.me\/(?:s\/)?([A-Za-z][A-Za-z0-9_]{3,31})/i);
    const handle = (m ? m[1] : line.replace(/^@/, '')).toLowerCase();
    if (HANDLE.test(handle)) {
      if (!publicHandles.includes(handle)) publicHandles.push(handle);
    } else {
      invalid.push(line);
    }
  }
  return { publicHandles, privateLinks, invalid };
}

type RowStatus = 'queued' | 'scanning' | 'active' | 'empty' | 'error';

const ROW_TEXT: Record<RowStatus, string> = {
  queued: 'waiting',
  scanning: 'reading…',
  active: 'read',
  empty: 'no public posts',
  error: 'could not read',
};

/** Paste 1–50 public channel links; they are read in the background and posts stream to the feed and map. */
export const BatchChannelScanner: React.FC = () => {
  const [text, setText] = useState('');
  const [limit, setLimit] = useState(10);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [batch, setBatch] = useState<BatchScanStart | null>(null);
  const [rows, setRows] = useState<Record<string, { status: RowStatus; new: number; error?: string | null }>>({});
  const [done, setDone] = useState<{ newPosts: number; failed: string[] } | null>(null);

  const preview = useMemo(() => previewChannelList(text), [text]);
  const tooMany = preview.publicHandles.length > MAX_BATCH_CHANNELS;

  useEffect(() => {
    if (!batch) return;
    return prahariApi.onScanProgress((e: ScanProgressEvent) => {
      if (e.batchId !== batch.batchId) return;
      if (e.type === 'CHANNEL_STATUS') {
        setRows((prev) => ({ ...prev, [e.channel]: { status: e.status, new: e.new, error: e.error } }));
      } else {
        setDone({ newPosts: e.newPosts, failed: e.failed });
        sound.playSuccessChime();
      }
    });
  }, [batch]);

  const start = async () => {
    setError(null);
    setStarting(true);
    try {
      sound.playClick();
      const res = await prahariApi.scanBatch(text.split(/\n+/).map((l) => l.trim()).filter(Boolean), limit);
      setRows(Object.fromEntries(res.channels.map((c) => [c, { status: 'queued' as RowStatus, new: 0 }])));
      setDone(null);
      setBatch(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The batch scan could not be started.');
    } finally {
      setStarting(false);
    }
  };

  const reset = () => {
    setBatch(null);
    setRows({});
    setDone(null);
    setText('');
  };

  // ---------------------------------------------------------------- progress view
  if (batch) {
    const list = batch.channels.map((c) => ({ channel: c, ...(rows[c] ?? { status: 'queued' as RowStatus, new: 0 }) }));
    const finished = list.filter((r) => r.status !== 'queued' && r.status !== 'scanning').length;
    const newPosts = list.reduce((n, r) => n + r.new, 0);
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between rounded-xl border border-cyan-500/25 bg-cyan-500/[0.05] p-3">
          <div className="text-xs text-cyan-100">
            {done ? 'Batch finished' : 'Reading channels'} · <b>{finished}</b>/{list.length} done · <b>{done ? done.newPosts : newPosts}</b> new posts
            <div className="mt-0.5 text-[11px] text-slate-400">
              {done
                ? 'New posts are already on the feed and map.'
                : 'Posts appear on the feed and map as each channel finishes. You can close this window; reading continues.'}
            </div>
          </div>
          {!done && <Loader2 className="h-4 w-4 animate-spin text-cyan-300" aria-hidden />}
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden>
          <div className="h-full bg-cyan-400 transition-all" style={{ width: `${(finished / Math.max(list.length, 1)) * 100}%` }} />
        </div>
        {batch.skippedPrivate.length > 0 && (
          <p className="text-[11px] text-amber-300/90">
            {batch.skippedPrivate.length} private or numeric link{batch.skippedPrivate.length === 1 ? '' : 's'} skipped: reading them would mean joining.
          </p>
        )}
        <ul className="max-h-56 space-y-0.5 overflow-y-auto rounded-xl border border-white/[0.06] bg-[#070A10] p-2 font-mono text-[11px]" aria-live="polite">
          {list.map((r) => (
            <li key={r.channel} className="flex items-center gap-2 px-1 py-0.5" title={r.error ?? undefined}>
              {r.status === 'active' ? (
                <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" aria-hidden />
              ) : r.status === 'error' || r.status === 'empty' ? (
                <XCircle className="h-3 w-3 shrink-0 text-rose-400" aria-hidden />
              ) : r.status === 'scanning' ? (
                <Loader2 className="h-3 w-3 shrink-0 animate-spin text-cyan-300" aria-hidden />
              ) : (
                <span className="h-3 w-3 shrink-0 rounded-full border border-slate-600" aria-hidden />
              )}
              <span className="truncate text-slate-200">{r.channel}</span>
              <span className="ml-auto shrink-0 text-slate-500">
                {ROW_TEXT[r.status]}
                {r.status === 'active' ? ` · ${r.new} new` : ''}
              </span>
            </li>
          ))}
        </ul>
        {done && (
          <button onClick={reset} className="w-full rounded-xl border border-white/10 py-2 text-xs text-slate-200 hover:bg-white/[0.05]">
            Scan another list
          </button>
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------- input view
  return (
    <div className="space-y-3">
      <div className="space-y-1.5 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
        <div className="flex items-center gap-2 font-medium text-slate-300">
          <Radio className="h-3.5 w-3.5 text-cyan-400" />
          <span>Scan public Telegram channels</span>
        </div>
        <p className="text-[11px] leading-relaxed text-slate-400">
          Paste 1 to {MAX_BATCH_CHANNELS} public channel links or @usernames, one per line. They are read without joining, 4 at a time, and new posts stream to the feed and map as each channel finishes.
        </p>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="batch-channels" className="font-mono text-[11px] text-slate-400">
          CHANNEL LINKS (ONE PER LINE):
        </label>
        <textarea
          id="batch-channels"
          rows={7}
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          placeholder={'https://t.me/channel_name\n@another_channel\nt.me/third_channel'}
          className="w-full resize-y rounded-xl border border-white/[0.08] bg-[#070A10] p-3 font-mono text-xs leading-relaxed text-white focus:border-cyan-500/50 focus:outline-none"
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
          <span className={tooMany ? 'text-rose-300' : 'text-cyan-300'}>
            {preview.publicHandles.length} public
            {tooMany ? ` (limit ${MAX_BATCH_CHANNELS})` : ''}
          </span>
          {preview.privateLinks.length > 0 && <span className="text-amber-300">{preview.privateLinks.length} private skipped</span>}
          {preview.invalid.length > 0 && <span className="text-slate-500">{preview.invalid.length} not recognised</span>}
          <label className="ml-auto flex items-center gap-1.5 text-slate-400">
            posts per channel
            <select value={limit} onChange={(e) => setLimit(Number(e.target.value))} className="rounded border border-white/10 bg-[#070A10] px-1 py-0.5 text-slate-200">
              {[5, 10, 20, 30, 50].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/[0.06] p-2.5 text-[11px] text-rose-200">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden /> {error}
        </div>
      )}

      <button
        onClick={start}
        disabled={starting || preview.publicHandles.length === 0 || tooMany}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-400 p-3 font-bold text-slate-950 shadow-[0_0_20px_rgba(34,211,238,0.3)] transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
        <span>
          {starting
            ? 'Starting…'
            : preview.publicHandles.length > 1
              ? `SCAN ALL ${preview.publicHandles.length} CHANNELS LIVE`
              : 'SCAN ALL CHANNELS LIVE'}
        </span>
      </button>
    </div>
  );
};
