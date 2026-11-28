import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, FileUp, Info, Plus, RefreshCw, X } from 'lucide-react';
import {
  prahariApi,
  type CustomKeyword,
  type KeywordStrength,
  type KeywordSuggestions,
  type RetroHunt,
  type WatchChannel,
  type WatchlistResponse,
} from '../services/api';
import { clearSession, getOfficer, hasRank, subscribeAccessToken } from '../services/accessToken';
import { sound } from '../utils/audio';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import { PulseStrip } from './watchlist/PulseStrip';
import { Constellation } from './watchlist/Constellation';
import { ReviewQueue } from './watchlist/ReviewQueue';
import { ChannelTable } from './watchlist/ChannelTable';
import { KeywordsPanel } from './watchlist/KeywordsPanel';
import { iconBtn, input } from './watchlist/shared';

type ListResult = { added: string[]; alreadyTracked: string[]; reactivated: string[]; skipped: { line: number; value: string; reason: string }[]; readingStarted: boolean };

/** Watchlist: what PRAHARI follows, how each channel was found, what needs a decision, and officer keywords. */
export const WatchlistPage: React.FC<{ onOpenPost: (postId: string) => void }> = ({ onOpenPost }) => {
  const reduced = usePrefersReducedMotion();
  const [officer, setOfficer] = useState(getOfficer());
  const [watch, setWatch] = useState<WatchlistResponse | null>(null);
  const [kw, setKw] = useState<{ keywords: CustomKeyword[]; categories: string[]; strengths: Record<KeywordStrength, string> } | null>(null);
  const [sugg, setSugg] = useState<KeywordSuggestions | null>(null);
  const [offline, setOffline] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [pulsing, setPulsing] = useState<Set<string>>(new Set());
  const [pulseRound, setPulseRound] = useState(0);
  const [newHandle, setNewHandle] = useState('');
  const [retro, setRetro] = useState<RetroHunt | null>(null);
  const [listResult, setListResult] = useState<ListResult | null>(null);
  const [showSkipped, setShowSkipped] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const seen = useRef<Map<string, number> | null>(null);

  useEffect(() => subscribeAccessToken(() => setOfficer(getOfficer())), []);
  const canManage = hasRank(officer, 'INSPECTOR');
  const rankHint = canManage ? undefined : `Needs INSPECTOR rank or above (you are ${officer?.rank ?? 'not signed in'})`;

  const load = useCallback(async () => {
    const [w, k, s] = await Promise.all([prahariApi.getWatchlist(), prahariApi.getKeywords(), prahariApi.getKeywordSuggestions()]);
    setOffline(w === null);
    if (w) {
      // channels whose post count went up since the last refresh pulse once on the map
      const prev = seen.current;
      const grown = new Set<string>();
      w.channels.forEach((c) => {
        if (prev && (prev.get(c.key) ?? c.postsSeen) < c.postsSeen) grown.add(c.key);
      });
      seen.current = new Map(w.channels.map((c) => [c.key, c.postsSeen]));
      if (grown.size) {
        setPulsing(grown);
        setPulseRound((r) => r + 1);
      }
    }
    setWatch(w);
    setKw(k);
    setSugg(s);
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  // Refresh as channels finish reading (batch scans and the background scanner report on the live stream),
  // at most once every 2 s so a 50-channel batch does not cause 50 reloads.
  const reloadTimer = useRef<number | null>(null);
  useEffect(() => {
    const off = prahariApi.onScanProgress((e) => {
      if (e.type === 'CHANNEL_STATUS' && e.status === 'scanning') return;
      if (reloadTimer.current !== null) return;
      reloadTimer.current = window.setTimeout(() => {
        reloadTimer.current = null;
        load();
      }, 2000);
    });
    return () => {
      off();
      if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current);
    };
  }, [load]);

  const say = (text: string, error = false) => {
    setMsg({ text, error });
    if (!error) sound.playSuccessChime();
  };
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  const addChannel = () =>
    run('add', async () => {
      const r = await prahariApi.addWatchChannel(newHandle.trim(), '');
      if (r.ok) {
        say(`Now tracking ${newHandle.trim()}`);
        setNewHandle('');
        await load();
      } else say(r.error || 'Could not add', true);
    });

  const importList = (file: File) =>
    run('import-list', async () => {
      const r = await prahariApi.importChannelList(file);
      if (r.ok && r.result) {
        setListResult(r.result);
        setShowSkipped(false);
        say(`${r.result.added.length} channel(s) added from ${file.name}${r.result.readingStarted ? '; reading them now' : ''}.`);
        await load();
        if (r.result.readingStarted) setTimeout(load, 20000);
      } else say(r.error || 'Import failed', true);
    });

  const setStatus = useCallback(
    (c: WatchChannel, status: 'ACTIVE' | 'PAUSED' | 'REMOVED') =>
      run(`${c.key}:${status}`, async () => {
        const r = await prahariApi.setWatchStatus(c.key, status);
        if (r.ok) await load();
        else say(r.error || 'Failed', true);
      }),
    [load],
  );

  const setLive = (c: WatchChannel, live: boolean) =>
    run(`${c.key}:live`, async () => {
      const r = await prahariApi.setWatchLive(c.key, live);
      if (r.ok) {
        say(live ? `${c.handle} is now read live.` : `Live reading off for ${c.handle}.`);
        await load();
      } else say(r.error || 'Failed', true);
    });

  const scan = (handle?: string) =>
    run(`scan:${handle ?? 'all'}`, async () => {
      sound.playRadarChirp();
      const r = await prahariApi.scanWatchlist(handle);
      say(r.ok ? r.message || 'Scan finished' : r.error || 'Scan failed', !r.ok);
      await load();
    });

  const trackAll = () => {
    const n = watch?.counts.CANDIDATE ?? 0;
    if (!n || !window.confirm(`Track all ${n} channel(s) waiting for review? Those with a public @username will be read live.`)) return;
    run('track-all', async () => {
      const r = await prahariApi.approveCandidates();
      if (r.ok && r.result) {
        const extra = r.result.limitReached ? ` ${r.result.stillToReview} left: the ${r.result.maxChannels}-channel limit is reached.` : '';
        say(`Now tracking ${r.result.approved.length} more channel(s)${r.result.readingStarted ? '; reading them now' : ''}.${extra}`);
        await load();
        if (r.result.readingStarted) setTimeout(load, 20000);
      } else say(r.error || 'Failed', true);
    });
  };

  const addKeyword = async (term: string, category: string, strength: KeywordStrength, note: string, source: 'OFFICER' | 'SUGGESTION') => {
    let ok = false;
    await run('kw', async () => {
      const r = await prahariApi.addKeyword({ term: term.trim(), category, strength, note: note.trim() || undefined, source });
      if (r.ok && r.keyword) {
        ok = true;
        say(`"${r.keyword.term}" is live for new messages.`);
        setRetro(r.retroHunt ?? null);
        await load();
      } else say(r.error || 'Could not add keyword', true);
    });
    return ok;
  };
  const removeKeyword = (k: CustomKeyword) =>
    run(`rm:${k.id}`, async () => {
      const r = await prahariApi.removeKeyword(k.id);
      if (r.ok) await load();
      else say(r.error || 'Failed', true);
    });
  const dismissSuggestion = (t: string) =>
    run(`dismiss:${t}`, async () => {
      await prahariApi.dismissKeywordSuggestion(t);
      await load();
    });

  const candidates = useMemo(
    () => (watch?.channels ?? []).filter((c) => c.status === 'CANDIDATE').sort((a, b) => (b.discoveredFrom ?? '').localeCompare(a.discoveredFrom ?? '') || a.handle.localeCompare(b.handle)),
    [watch],
  );
  const tracked = useMemo(() => (watch?.channels ?? []).filter((c) => c.status !== 'CANDIDATE' && c.status !== 'REMOVED'), [watch]);

  return (
    <div className="h-full w-full overflow-y-auto bg-[#070A10] px-3 pb-28 pt-3 text-slate-200 sm:px-5">
      {/* header: one line of actions */}
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="mr-2 font-mono text-sm tracking-[0.25em] text-white">WATCHLIST</h1>
        <form
          className="flex min-w-[220px] flex-1 gap-1.5 sm:max-w-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (newHandle.trim()) addChannel();
          }}
        >
          <input value={newHandle} onChange={(e) => setNewHandle(e.target.value)} placeholder="@channel or t.me/link" aria-label="Channel to track" spellCheck={false} className={`${input} flex-1 font-mono`} />
          <button type="submit" disabled={!newHandle.trim() || !!busy} className={iconBtn} aria-label="Track this channel">
            <Plus className="h-3 w-3" aria-hidden /> TRACK
          </button>
        </form>
        <input
          ref={fileRef}
          type="file"
          accept=".txt,text/plain"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) importList(f);
            e.target.value = '';
          }}
        />
        <button onClick={() => fileRef.current?.click()} disabled={!!busy || !canManage} title={rankHint ?? 'Upload a .txt file: one t.me link or @channel per line'} className={`${iconBtn} border-cyan-400/40 text-cyan-200`}>
          <FileUp className="h-3 w-3" aria-hidden /> {busy === 'import-list' ? 'IMPORTING…' : 'IMPORT .TXT'}
        </button>
        <button onClick={() => scan()} disabled={!!busy || !watch} title="Read the live channels that are due now" className={iconBtn}>
          <RefreshCw className={`h-3 w-3 ${busy === 'scan:all' ? 'animate-spin' : ''}`} aria-hidden /> SCAN NOW
        </button>
        <button onClick={() => setShowHelp((v) => !v)} aria-expanded={showHelp} aria-label="How this works" className={`${iconBtn} ml-auto`}>
          <Info className="h-3.5 w-3.5" aria-hidden />
        </button>
      </header>

      {showHelp && (
        <div className="mb-3 grid gap-2 rounded-2xl border border-white/[0.07] bg-[#0C101A] p-3 text-xs leading-relaxed text-slate-400 sm:grid-cols-3">
          <p><b className="text-slate-200">Tracked.</b> Every channel from imported data or an uploaded list. Channels you add are re-read every {watch?.limits.intervalMinutes ?? 15} min; dataset names are not read live unless an inspector switches it on.</p>
          <p><b className="text-slate-200">Discovered.</b> A channel mentioned in a <i>flagged</i> post (t.me link, @mention, forward, link in bio) is added automatically, up to {watch?.limits.maxDepth ?? 2} hops away. Mentions in ordinary posts wait for review.</p>
          <p><b className="text-slate-200">Read-only.</b> PRAHARI reads public channels only. It never joins, posts or messages. Every decision here is written to the audit log.</p>
        </div>
      )}

      {!offline && !canManage && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          <span>Import, track all, keywords and removing need an <b>INSPECTOR</b> or <b>DSP</b> login. {officer ? `You are ${officer.rank} ${officer.fullName}.` : 'No officer is signed in.'}</span>
          <button onClick={() => { clearSession(); window.location.reload(); }} className="ml-auto rounded border border-amber-400/60 px-2 py-0.5 font-mono text-[11px] hover:bg-amber-500/20 focus-visible:ring-2 focus-visible:ring-amber-400/70">
            {officer ? 'SWITCH OFFICER' : 'SIGN IN AS AN OFFICER'}
          </button>
        </div>
      )}
      {offline && <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">Backend not reachable, or not signed in.</div>}
      {msg && (
        <div className={`mb-3 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 font-mono text-xs ${msg.error ? 'border-rose-500/40 bg-rose-500/10 text-rose-200' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'}`} role="status">
          <span className="truncate">{msg.text}</span>
          <button onClick={() => setMsg(null)} aria-label="Dismiss message" className="rounded p-0.5 focus-visible:ring-2 focus-visible:ring-white/50"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}
      {listResult && (
        <div className="mb-3 rounded-xl border border-cyan-400/25 bg-cyan-400/[0.05] px-3 py-2 font-mono text-[11px] text-cyan-100">
          <div className="flex items-center gap-2">
            <span>{listResult.added.length} added · {listResult.reactivated.length} now live · {listResult.alreadyTracked.length} already tracked</span>
            {listResult.skipped.length > 0 && (
              <button onClick={() => setShowSkipped((v) => !v)} aria-expanded={showSkipped} className="inline-flex items-center gap-0.5 rounded text-amber-200 hover:text-amber-100 focus-visible:ring-2 focus-visible:ring-amber-400/60">
                · {listResult.skipped.length} skipped <ChevronDown className={`h-3 w-3 transition-transform ${showSkipped ? 'rotate-180' : ''}`} aria-hidden />
              </button>
            )}
            <button onClick={() => setListResult(null)} aria-label="Close import result" className="ml-auto rounded p-0.5 focus-visible:ring-2 focus-visible:ring-cyan-400/60"><X className="h-3 w-3" /></button>
          </div>
          {showSkipped && (
            <ul className="mt-1 max-h-28 overflow-y-auto text-[10px] text-amber-200/90">
              {listResult.skipped.map((s) => (
                <li key={s.line} className="truncate" title={s.reason}>line {s.line}: {s.value}: {s.reason.split(':')[0]}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          <PulseStrip watch={watch} reduced={reduced} />
          {watch && (
            <section className="rounded-2xl border border-white/[0.07] bg-[#0C101A] bg-[radial-gradient(ellipse_at_center,rgba(0,229,255,0.05),transparent_65%)] p-3" aria-label="Channel constellation">
              <Constellation watch={watch} selected={selected} pulsing={pulsing} pulseRound={pulseRound} reduced={reduced} onSelect={(k) => setSelected((s) => (s === k ? null : k))} />
            </section>
          )}
          {candidates.length > 0 && (
            <ReviewQueue
              candidates={candidates}
              links={watch?.links ?? []}
              canManage={canManage}
              busy={!!busy}
              rankHint={rankHint}
              onTrack={(c) => setStatus(c, 'ACTIVE')}
              onDismiss={(c) => setStatus(c, 'REMOVED')}
              onTrackAll={trackAll}
              onOpenPost={onOpenPost}
            />
          )}
          <ChannelTable
            channels={tracked}
            selected={selected}
            busy={busy}
            canManage={canManage}
            rankHint={rankHint}
            onSelect={(k) => setSelected((s) => (s === k ? null : k))}
            onScan={(c) => scan(c.handle)}
            onLive={setLive}
            onStatus={setStatus}
          />
        </div>
        <aside className="min-w-0">
          <KeywordsPanel
            kw={kw}
            sugg={sugg}
            retro={retro}
            busy={busy}
            canManage={canManage}
            rankHint={rankHint}
            onAdd={addKeyword}
            onRemove={removeKeyword}
            onDismiss={dismissSuggestion}
            onCloseRetro={() => setRetro(null)}
            onOpenPost={onOpenPost}
          />
        </aside>
      </div>
    </div>
  );
};
