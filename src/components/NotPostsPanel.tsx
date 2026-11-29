import React, { useState } from 'react';
import { FileQuestion, Loader2, Radio, Upload } from 'lucide-react';
import { prahariApi, type NotPostsDetail } from '../services/api';
import type { InterceptPost, Platform } from '../types';
import { sound } from '../utils/audio';

const KIND_TEXT: Record<NotPostsDetail['looksLike'], string> = {
  reference_list: 'List of reports',
  channel_list: 'Channel list',
  table: 'Table without a text column',
};

// One uploaded file that is not a set of posts: what it is, its channels to track, and (plain tables only) a text column to pick.
const NotPostsCard: React.FC<{
  file: File;
  detail: NotPostsDetail;
  platform: Platform;
  onIngestPosts: (posts: InterceptPost[]) => void;
}> = ({ file, detail, platform, onIngestPosts }) => {
  const [busy, setBusy] = useState<'track' | 'import' | null>(null);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const [column, setColumn] = useState('');

  // Adds the file's public channels to the watchlist; the server starts reading them at once.
  const track = async () => {
    setBusy('track');
    setNote(null);
    sound.playClick();
    const list = new File([detail.channels.join('\n')], detail.filename, { type: 'text/plain' });
    const out = await prahariApi.importChannelList(list);
    setBusy(null);
    if (out.ok && out.result) {
      sound.playSuccessChime();
      const r = out.result;
      const fresh = r.added.length + r.reactivated.length;
      setNote({
        text: fresh
          ? `${fresh} channel${fresh === 1 ? '' : 's'} added to the watchlist${r.readingStarted ? ' and being read now; new posts will appear on the feed' : ''}.`
          : `Already on the watchlist (${r.alreadyTracked.join(', ')}).`,
      });
    } else {
      setNote({ text: out.error || 'Could not add the channels.', error: true });
    }
  };

  // Imports a plain table using the column the officer picked as the message text.
  const importWithColumn = async () => {
    if (!column) return;
    setBusy('import');
    setNote(null);
    try {
      const res = await prahariApi.ingestFile(file, platform, column);
      if (res.records?.length) onIngestPosts(res.records);
      sound.playSuccessChime();
      setNote({ text: `${res.ingested_count} post${res.ingested_count === 1 ? '' : 's'} imported from column "${column}"${res.duplicates_skipped ? `, ${res.duplicates_skipped} already stored` : ''}.` });
    } catch (err) {
      setNote({ text: err instanceof Error ? err.message : 'Import failed', error: true });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.05] p-3 text-xs">
      <div className="flex items-center gap-2">
        <FileQuestion className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden />
        <span className="truncate font-mono text-amber-100">{detail.filename}</span>
        <span className="ml-auto shrink-0 rounded border border-amber-400/30 px-1.5 py-px font-mono text-[9px] text-amber-200">{KIND_TEXT[detail.looksLike]}</span>
      </div>
      <p className="leading-relaxed text-slate-300">{detail.message}</p>

      {detail.channels.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1">
            {detail.channels.slice(0, 12).map((c) => (
              <span key={c} className="rounded-full border border-cyan-400/30 px-2 py-0.5 font-mono text-[10px] text-cyan-200">{c}</span>
            ))}
            {detail.channels.length > 12 && <span className="font-mono text-[10px] text-slate-500">+{detail.channels.length - 12} more</span>}
          </div>
          <button
            type="button"
            onClick={track}
            disabled={!!busy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-400/10 px-3 py-1.5 font-mono text-[10px] font-semibold text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-50"
          >
            {busy === 'track' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Radio className="h-3 w-3" aria-hidden />}
            TRACK &amp; READ {detail.channels.length} CHANNEL{detail.channels.length === 1 ? '' : 'S'}
          </button>
        </div>
      )}

      {detail.textColumnChoosable && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-2">
          <label className="text-[11px] text-slate-400" htmlFor={`col-${detail.filename}`}>
            If one column holds the post text:
          </label>
          <select
            id={`col-${detail.filename}`}
            value={column}
            onChange={(e) => setColumn(e.target.value)}
            className="rounded border border-white/10 bg-[#070A10] px-1.5 py-1 font-mono text-[11px] text-slate-200"
          >
            <option value="">choose column…</option>
            {detail.columns.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={importWithColumn}
            disabled={!column || !!busy}
            className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 font-mono text-[10px] text-slate-200 hover:bg-white/[0.05] disabled:opacity-40"
          >
            {busy === 'import' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Upload className="h-3 w-3" aria-hidden />}
            IMPORT AS POSTS
          </button>
        </div>
      )}
      {detail.looksLike === 'reference_list' && (
        <p className="text-[10px] text-slate-500">Its rows describe reports about channels, so they are not imported as posts (that would create evidence nobody posted).</p>
      )}

      {note && <p className={`text-[11px] ${note.error ? 'text-rose-300' : 'text-emerald-300'}`}>{note.text}</p>}
    </div>
  );
};

/** Files from an import that held no posts, each with what can be done with it instead. */
export const NotPostsPanel: React.FC<{
  items: { file: File; detail: NotPostsDetail }[];
  platform: Platform;
  onIngestPosts: (posts: InterceptPost[]) => void;
}> = ({ items, platform, onIngestPosts }) => (
  <div className="space-y-2">
    {items.map((it) => (
      <NotPostsCard key={it.detail.filename + it.file.size} file={it.file} detail={it.detail} platform={platform} onIngestPosts={onIngestPosts} />
    ))}
  </div>
);
