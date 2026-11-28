import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, FileUp, Lightbulb, Pause, Play, Plus, Radar, RefreshCw, Tags, Trash2, X } from 'lucide-react';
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

const STATUS_STYLE: Record<string, string> = {
  ACTIVE: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10',
  CANDIDATE: 'text-amber-300 border-amber-500/30 bg-amber-500/10',
  PAUSED: 'text-slate-400 border-white/10 bg-white/[0.03]',
  UNREACHABLE: 'text-rose-300 border-rose-500/30 bg-rose-500/10',
};
const SOURCE_LABEL: Record<string, string> = { DATASET: 'dataset', LIVE: 'live scan', MANUAL: 'added by officer', DISCOVERED: 'auto-discovered' };
const KIND_LABEL: Record<string, string> = { TME_LINK: 't.me link', HANDLE: '@mention', FORWARDED_FROM: 'forwarded from' };
const CATEGORY_LABEL: Record<string, string> = { DRUGS: 'Drugs', ARMS: 'Arms', DOCUMENTS: 'Fake documents', FINANCIAL: 'Mule / financial' };
const STRENGTH_LABEL: Record<KeywordStrength, string> = { ALWAYS: 'Always flag', STRONG: 'Strong', WEAK: 'Weak' };

const card = 'rounded-xl border border-white/[0.08] bg-[#0C101A] p-3';
const input = 'bg-[#070A10] border border-white/10 rounded px-2 py-1 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/40';
const smallBtn = 'flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono transition-colors disabled:opacity-40 disabled:cursor-not-allowed';

/** Channel watchlist (live tracking + auto-discovered channels) and officer keywords (+ suggested new slang). */
export const WatchlistPage: React.FC<{ onOpenPost: (postId: string) => void }> = ({ onOpenPost }) => {
  const [officer, setOfficer] = useState(getOfficer());
  const [watch, setWatch] = useState<WatchlistResponse | null>(null);
  const [kw, setKw] = useState<{ keywords: CustomKeyword[]; categories: string[]; strengths: Record<KeywordStrength, string> } | null>(null);
  const [sugg, setSugg] = useState<KeywordSuggestions | null>(null);
  const [offline, setOffline] = useState(false);
  const [filter, setFilter] = useState<'ALL' | 'ACTIVE' | 'CANDIDATE' | 'UNREACHABLE' | 'PAUSED'>('ALL');
  const [newHandle, setNewHandle] = useState('');
  const [newReason, setNewReason] = useState('');
  const [term, setTerm] = useState('');
  const [category, setCategory] = useState('DRUGS');
  const [strength, setStrength] = useState<KeywordStrength>('STRONG');
  const [note, setNote] = useState('');
  const [retro, setRetro] = useState<RetroHunt | null>(null);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [listResult, setListResult] = useState<{ added: string[]; alreadyTracked: string[]; reactivated: string[]; skipped: { line: number; value: string; reason: string }[]; readingStarted: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => subscribeAccessToken(() => setOfficer(getOfficer())), []);
  const canManage = hasRank(officer, 'INSPECTOR');

  const load = useCallback(async () => {
    const [w, k, s] = await Promise.all([prahariApi.getWatchlist(), prahariApi.getKeywords(), prahariApi.getKeywordSuggestions()]);
    setOffline(w === null);
    setWatch(w);
    setKw(k);
    setSugg(s);
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000); // pick up auto-discovered channels and scanner results
    return () => clearInterval(t);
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
      const r = await prahariApi.addWatchChannel(newHandle.trim(), newReason.trim());
      if (r.ok) {
        say(`Now tracking ${newHandle.trim()}`);
        setNewHandle('');
        setNewReason('');
        await load();
      } else say(r.error || 'Could not add', true);
    });

  const setStatus = (c: WatchChannel, status: 'ACTIVE' | 'PAUSED' | 'REMOVED') =>
    run(`${c.handle}:${status}`, async () => {
      const r = await prahariApi.setWatchStatus(c.key, status);
      if (r.ok) await load();
      else say(r.error || 'Failed', true);
    });

  const importList = (file: File) =>
    run('import-list', async () => {
      const r = await prahariApi.importChannelList(file);
      if (r.ok && r.result) {
        setListResult(r.result);
        say(`${r.result.added.length} channel(s) added from ${file.name}${r.result.readingStarted ? '; reading them now in the background' : ''}.`);
        await load();
        if (r.result.readingStarted) setTimeout(load, 20000);
      } else say(r.error || 'Import failed', true);
    });

  const trackAll = () => {
    const n = watch?.counts.CANDIDATE ?? 0;
    if (!n || !window.confirm(`Track all ${n} channel(s) waiting for review? Those with a public @username will be read live.`)) return;
    run('track-all', async () => {
      const r = await prahariApi.approveCandidates();
      if (r.ok && r.result) {
        const extra = r.result.limitReached ? ` ${r.result.stillToReview} left: the ${r.result.maxChannels}-channel limit is reached.` : '';
        say(`Now tracking ${r.result.approved.length} more channel(s)${r.result.readingStarted ? '; reading them in the background' : ''}.${extra}`);
        await load();
        if (r.result.readingStarted) setTimeout(load, 20000);
      } else say(r.error || 'Failed', true);
    });
  };

  const setLive = (c: WatchChannel, live: boolean) =>
    run(`${c.key}:live`, async () => {
      const r = await prahariApi.setWatchLive(c.key, live);
      if (r.ok) {
        say(live ? `${c.handle} will now be read live every ${watch?.limits.intervalMinutes ?? 15} min.` : `Live reading off for ${c.handle}.`);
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

  const addKeyword = (t = term, c = category, s = strength, source: 'OFFICER' | 'SUGGESTION' = 'OFFICER') =>
    run('kw', async () => {
      const r = await prahariApi.addKeyword({ term: t.trim(), category: c, strength: s, note: note.trim() || undefined, source });
      if (r.ok && r.keyword) {
        say(`Keyword "${r.keyword.term}" is live: new messages are checked for it from now on.`);
        setRetro(r.retroHunt ?? null);
        setTerm('');
        setNote('');
        await load();
      } else say(r.error || 'Could not add keyword', true);
    });

  const removeKeyword = (k: CustomKeyword) =>
    run(`rm:${k.id}`, async () => {
      const r = await prahariApi.removeKeyword(k.id);
      if (r.ok) await load();
      else say(r.error || 'Failed', true);
    });

  const dismiss = (t: string) =>
    run(`dismiss:${t}`, async () => {
      await prahariApi.dismissKeywordSuggestion(t);
      await load();
    });

  const channels = (watch?.channels ?? []).filter((c) => filter === 'ALL' || c.status === filter);
  const activeKeywords = (kw?.keywords ?? []).filter((k) => k.active);
  const rankHint = canManage ? undefined : `Needs INSPECTOR rank or above (you are ${officer?.rank ?? 'not signed in'})`;

  return (
    <div className="h-full w-full overflow-y-auto bg-[#070A10] p-3 pb-28 text-slate-200">
      {offline && (
        <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          The backend is not reachable (or you are not signed in), so the watchlist and keywords cannot load.
        </div>
      )}
      {!offline && !canManage && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-100">
          <span>
            Importing a channel list, adding keywords, going live and removing channels need an <b>INSPECTOR</b> or <b>DSP</b> login.{' '}
            {officer ? `You are signed in as ${officer.rank} ${officer.fullName}.` : 'This browser has no officer sign-in.'}
          </span>
          <button
            onClick={() => {
              clearSession();
              window.location.reload();
            }}
            className="ml-auto rounded border border-amber-400/60 px-2 py-0.5 font-mono text-[11px] text-amber-100 hover:bg-amber-500/20"
          >
            {officer ? 'SWITCH OFFICER' : 'SIGN IN AS AN OFFICER'}
          </button>
        </div>
      )}
      {msg && (
        <div className={`mb-3 flex items-start justify-between gap-2 rounded-lg border p-2 text-xs font-mono ${msg.error ? 'border-rose-500/40 bg-rose-500/10 text-rose-200' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'}`} role="status">
          <span>{msg.text}</span>
          <button onClick={() => setMsg(null)} aria-label="Dismiss"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      <div className="grid gap-3 xl:grid-cols-[1.25fr_1fr]">
        {/* ============================== CHANNELS ============================== */}
        <section className="space-y-3">
          <div className={card}>
            <header className="mb-2 flex flex-wrap items-center gap-2">
              <Radar className="h-4 w-4 text-cyan-400" />
              <h2 className="text-sm font-semibold">Channel watchlist</h2>
              <span className="text-[10px] font-mono text-slate-500">
                {watch ? `${watch.counts.ACTIVE} tracked · ${watch.counts.LIVE} read live · ${watch.counts.CANDIDATE} to review · ${watch.counts.UNREACHABLE} unreachable` : '…'}
              </span>
              <button
                onClick={() => scan()}
                disabled={!!busy || !watch}
                className={`${smallBtn} ml-auto border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/10`}
                title="Read the live channels that are due now"
              >
                <RefreshCw className={`h-3 w-3 ${busy === 'scan:all' ? 'animate-spin' : ''}`} /> SCAN DUE NOW
              </button>
            </header>
            <p className="mb-1.5 text-[10px] font-mono">
              {watch?.scanner.collector === 'telegram_api' ? (
                <span className="text-emerald-300">● Reading through the official Telegram API: profile, full history, views, forwards, replies, authors</span>
              ) : (
                <span className="text-amber-300">● Reading the public web preview (t.me/s): latest ~20 posts per channel. Set the Telegram API keys on the server for full data.</span>
              )}
            </p>
            <p className="mb-2 text-[10px] leading-relaxed text-slate-500">
              Every channel in imported data is tracked. When a tracked channel posts a flagged message that mentions another channel
              (t.me link, @mention or forward), that channel is added automatically, up to {watch?.limits.maxDepth ?? 2} hops away; mentions
              in ordinary posts are listed for review. Channels you add here are read live every {watch?.limits.intervalMinutes ?? 15} min
              {watch?.scanner.backgroundScanner ? '' : ' (background scanner is off on this server; use Scan)'}. Names from imported data are
              never read live automatically (they may be synthetic and match a real channel); an inspector can switch live reading on.
              {watch?.scanner.lastCycle && ` Last scan: ${new Date(watch.scanner.lastCycle.finishedAt).toLocaleTimeString('en-IN')}, ${watch.scanner.lastCycle.newPosts} new post(s).`}
            </p>
            <form
              className="flex flex-wrap gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (newHandle.trim()) addChannel();
              }}
            >
              <input value={newHandle} onChange={(e) => setNewHandle(e.target.value)} placeholder="@channel or t.me/channel" className={`${input} flex-1 min-w-[160px] font-mono`} spellCheck={false} />
              <input value={newReason} onChange={(e) => setNewReason(e.target.value)} placeholder="reason (optional)" maxLength={300} className={`${input} flex-1 min-w-[140px]`} />
              <button type="submit" disabled={!newHandle.trim() || !!busy} className={`${smallBtn} border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10`}>
                <Plus className="h-3 w-3" /> TRACK
              </button>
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
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={!!busy || !canManage}
                title={rankHint ?? 'Upload a .txt file with one t.me link or @channel per line'}
                className={`${smallBtn} border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10`}
              >
                <FileUp className="h-3 w-3" /> {busy === 'import-list' ? 'IMPORTING…' : 'IMPORT LIST (.txt)'}
              </button>
            </form>
            {listResult && (
              <div className="mt-2 rounded-lg border border-cyan-500/30 bg-cyan-500/[0.06] p-2 text-[10px] font-mono text-cyan-100">
                <div className="flex justify-between">
                  <span>
                    {listResult.added.length} added · {listResult.reactivated.length} switched to live · {listResult.alreadyTracked.length} already tracked · {listResult.skipped.length} skipped
                  </span>
                  <button onClick={() => setListResult(null)} aria-label="Close"><X className="h-3 w-3" /></button>
                </div>
                {listResult.skipped.length > 0 && (
                  <ul className="mt-1 max-h-24 overflow-y-auto text-amber-200/90">
                    {listResult.skipped.map((sk) => (
                      <li key={sk.line}>line {sk.line}: {sk.value} ({sk.reason})</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className={card}>
            <div className="mb-2 flex flex-wrap gap-1 text-[10px] font-mono">
              {(['ALL', 'CANDIDATE', 'ACTIVE', 'UNREACHABLE', 'PAUSED'] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`px-2 py-0.5 rounded border ${filter === f ? 'border-cyan-500/50 text-cyan-200 bg-cyan-500/10' : 'border-white/10 text-slate-400 hover:text-white'}`}
                >
                  {f === 'CANDIDATE' ? 'TO REVIEW' : f}
                  {f !== 'ALL' && watch ? ` · ${watch.counts[f]}` : ''}
                </button>
              ))}
              {!!watch?.counts.CANDIDATE && (
                <button
                  onClick={trackAll}
                  disabled={!!busy || !canManage}
                  title={rankHint ?? 'Track every channel waiting for review'}
                  className="ml-auto flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-500/50 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Check className="h-3 w-3" /> {busy === 'track-all' ? 'TRACKING…' : `TRACK ALL ${watch.counts.CANDIDATE} TO REVIEW`}
                </button>
              )}
            </div>
            <ul className="space-y-1.5">
              {channels.map((c) => (
                <li key={c.key} className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {c.url ? (
                      <a href={c.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 font-mono text-xs text-cyan-300 hover:underline">
                        {c.handle} <ExternalLink className="h-3 w-3 opacity-60" />
                      </a>
                    ) : (
                      <span className="font-mono text-xs text-cyan-300" title="Known only by display name (no @username in the data)">{c.displayName || c.handle}</span>
                    )}
                    {c.live && c.status === 'ACTIVE' && (
                      <span className="flex items-center gap-1 px-1.5 py-px rounded border border-cyan-500/40 bg-cyan-500/10 text-[9px] font-mono text-cyan-200">
                        <span className="h-1.5 w-1.5 rounded-full bg-cyan-300 animate-pulse" /> LIVE
                      </span>
                    )}
                    <span className={`px-1.5 py-px rounded border text-[9px] font-mono ${STATUS_STYLE[c.status] ?? ''}`}>{c.status === 'CANDIDATE' ? 'TO REVIEW' : c.status}</span>
                    <span className="text-[9px] font-mono text-slate-500">{SOURCE_LABEL[c.source]}{c.depth ? ` · hop ${c.depth}` : ''}</span>
                    {c.subscribers != null && <span className="text-[9px] font-mono text-slate-400">· {c.subscribers.toLocaleString('en-IN')} {c.profile?.type === 'group' ? 'members' : 'subscribers'}</span>}
                    {c.profile?.scam && <span className="px-1 rounded bg-rose-500/20 text-[9px] font-mono text-rose-200">TELEGRAM: SCAM</span>}
                    {c.profile?.fake && <span className="px-1 rounded bg-rose-500/20 text-[9px] font-mono text-rose-200">TELEGRAM: FAKE</span>}
                    {c.profile?.verified && <span className="px-1 rounded bg-sky-500/20 text-[9px] font-mono text-sky-200">VERIFIED</span>}
                    <span className="text-[9px] font-mono text-slate-500">· {c.postsSeen} posts · <span className={c.flaggedSeen ? 'text-rose-300' : ''}>{c.flaggedSeen} flagged</span></span>
                    <div className="ml-auto flex gap-1">
                      {c.status === 'CANDIDATE' && (
                        <button onClick={() => setStatus(c, 'ACTIVE')} disabled={!!busy} className={`${smallBtn} border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10`}>
                          <Check className="h-3 w-3" /> TRACK
                        </button>
                      )}
                      {c.live && c.status === 'ACTIVE' && (
                        <button onClick={() => scan(c.handle)} disabled={!!busy} className={`${smallBtn} border-white/10 text-slate-300 hover:text-white`} title="Read this channel's public preview now">
                          <RefreshCw className={`h-3 w-3 ${busy === `scan:${c.handle}` ? 'animate-spin' : ''}`} /> SCAN
                        </button>
                      )}
                      {c.hasUsername && c.status === 'ACTIVE' && (
                        <button
                          onClick={() => setLive(c, !c.live)}
                          disabled={!!busy || !canManage}
                          title={rankHint ?? (c.live ? 'Stop reading this channel live' : "Read this channel's public Telegram page every few minutes")}
                          className={`${smallBtn} ${c.live ? 'border-white/10 text-slate-400 hover:text-white' : 'border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10'}`}
                        >
                          {c.live ? 'LIVE OFF' : 'GO LIVE'}
                        </button>
                      )}
                      {c.status === 'ACTIVE' && (
                        <button onClick={() => setStatus(c, 'PAUSED')} disabled={!!busy} className={`${smallBtn} border-white/10 text-slate-400 hover:text-white`}>
                          <Pause className="h-3 w-3" />
                        </button>
                      )}
                      {(c.status === 'PAUSED' || c.status === 'UNREACHABLE') && (
                        <button onClick={() => setStatus(c, 'ACTIVE')} disabled={!!busy} className={`${smallBtn} border-white/10 text-slate-400 hover:text-white`} title="Track again">
                          <Play className="h-3 w-3" />
                        </button>
                      )}
                      <button onClick={() => setStatus(c, 'REMOVED')} disabled={!!busy || !canManage} title={rankHint ?? 'Stop tracking'} className={`${smallBtn} border-white/10 text-slate-500 hover:text-rose-300`}>
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  {(c.title || c.about) && (
                    <p className="mt-1 text-[10px] text-slate-400 leading-snug">
                      {c.title && <span className="text-slate-300">{c.title}</span>}
                      {c.about && <span className="text-slate-500"> · {c.about.slice(0, 160)}{c.about.length > 160 ? '…' : ''}</span>}
                      {c.profile?.createdAt && <span className="text-slate-600"> · created {new Date(c.profile.createdAt).toLocaleDateString('en-IN')}</span>}
                    </p>
                  )}
                  {(c.discoveredFrom || c.lastResult || c.reason) && (
                    <p className="mt-1 text-[10px] text-slate-500 font-mono leading-snug">
                      {c.discoveredFrom && (
                        <>
                          found via {c.discoveredFrom}
                          {c.discoveredPostId && (
                            <button className="ml-1 text-cyan-400/80 hover:underline" onClick={() => onOpenPost(c.discoveredPostId!)}>
                              (post {c.discoveredPostId})
                            </button>
                          )}
                          {' · '}
                        </>
                      )}
                      {!c.discoveredFrom && c.reason && `${c.reason} · `}
                      {c.lastResult ? `last read ${c.lastScannedAt ? new Date(c.lastScannedAt).toLocaleString('en-IN') : ''}: ${c.lastResult}` : c.live ? 'not read live yet' : 'tracked from imported data'}
                    </p>
                  )}
                </li>
              ))}
              {watch && channels.length === 0 && <li className="text-xs text-slate-500">No channels here yet. Import the dataset or add one above.</li>}
            </ul>
          </div>

          {watch && watch.links.length > 0 && (
            <div className={card}>
              <h3 className="mb-1.5 text-xs font-semibold">Channel-to-channel mentions</h3>
              <ul className="max-h-48 space-y-0.5 overflow-y-auto text-[10px] font-mono text-slate-400">
                {watch.links.map((l) => (
                  <li key={`${l.from}>${l.to}>${l.kind}`}>
                    <span className="text-cyan-300">{l.from}</span> → <span className="text-cyan-300">{l.to}</span>{' '}
                    <span className="text-slate-500">({KIND_LABEL[l.kind]}, {l.posts} post{l.posts === 1 ? '' : 's'}{l.flaggedPosts ? `, ${l.flaggedPosts} flagged` : ''})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* ============================== KEYWORDS ============================== */}
        <section className="space-y-3">
          <div className={card}>
            <header className="mb-2 flex items-center gap-2">
              <Tags className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold">Keywords added by officers</h2>
              <span className="text-[10px] font-mono text-slate-500">{activeKeywords.length} active</span>
            </header>
            <form
              className="grid gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (term.trim()) addKeyword();
              }}
            >
              <div className="flex flex-wrap gap-1.5">
                <input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="new slang / code word" maxLength={60} className={`${input} flex-1 min-w-[140px]`} />
                <select value={category} onChange={(e) => setCategory(e.target.value)} className={input}>
                  {(kw?.categories ?? ['DRUGS', 'ARMS', 'DOCUMENTS', 'FINANCIAL']).map((c) => (
                    <option key={c} value={c}>{CATEGORY_LABEL[c] ?? c}</option>
                  ))}
                </select>
                <select value={strength} onChange={(e) => setStrength(e.target.value as KeywordStrength)} className={input} title={kw?.strengths[strength]}>
                  {(['ALWAYS', 'STRONG', 'WEAK'] as const).map((s) => (
                    <option key={s} value={s}>{STRENGTH_LABEL[s]}</option>
                  ))}
                </select>
              </div>
              <div className="flex gap-1.5">
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="where you learnt it (optional)" maxLength={300} className={`${input} flex-1`} />
                <button type="submit" disabled={!term.trim() || !!busy || !canManage} title={rankHint} className={`${smallBtn} border-amber-500/40 text-amber-200 hover:bg-amber-500/10`}>
                  <Plus className="h-3 w-3" /> ADD
                </button>
              </div>
              <p className="text-[10px] text-slate-500">{kw?.strengths[strength]}. Takes effect for new messages immediately.{!canManage && ` ${rankHint}.`}</p>
            </form>

            {retro && (
              <div className="mt-2 rounded-lg border border-cyan-500/30 bg-cyan-500/[0.06] p-2 text-[10px] font-mono text-cyan-100">
                <div className="mb-1 flex items-center justify-between">
                  <span>
                    "{retro.term}" appears in {retro.matches} earlier message(s), {retro.previouslyUnflagged} of them not flagged before.
                  </span>
                  <button onClick={() => setRetro(null)} aria-label="Close"><X className="h-3 w-3" /></button>
                </div>
                <ul className="max-h-32 space-y-0.5 overflow-y-auto">
                  {retro.sample.map((m) => (
                    <li key={m.postId}>
                      <button className="text-left hover:underline" onClick={() => onOpenPost(m.postId)}>
                        <span className={m.flagged ? 'text-rose-300' : 'text-amber-300'}>{m.flagged ? 'flagged' : 'missed'}</span> {m.channel}: {m.excerpt.slice(0, 90)}…
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-slate-400">{retro.note}</p>
              </div>
            )}

            <ul className="mt-2 space-y-1">
              {activeKeywords.map((k) => (
                <li key={k.id} className="flex flex-wrap items-center gap-1.5 rounded border border-white/[0.06] px-2 py-1 text-[11px]">
                  <span className="font-mono text-amber-200">{k.term}</span>
                  <span className="text-[9px] font-mono text-slate-500">{CATEGORY_LABEL[k.category] ?? k.category} · {STRENGTH_LABEL[k.strength]}{k.source === 'SUGGESTION' ? ' · from suggestion' : ''}</span>
                  <span className="truncate text-[9px] text-slate-600" title={k.note ?? ''}>by {k.addedBy}</span>
                  <button onClick={() => removeKeyword(k)} disabled={!!busy || !canManage} title={rankHint ?? 'Remove keyword'} className={`${smallBtn} ml-auto border-white/10 text-slate-500 hover:text-rose-300`}>
                    <Trash2 className="h-3 w-3" />
                  </button>
                </li>
              ))}
              {kw && activeKeywords.length === 0 && <li className="text-[11px] text-slate-500">No officer keywords yet. The built-in slang list is always active.</li>}
            </ul>
          </div>

          <div className={card}>
            <header className="mb-1 flex items-center gap-2">
              <Lightbulb className="h-4 w-4 text-yellow-300" />
              <h2 className="text-sm font-semibold">Possible new slang</h2>
              <span className="text-[10px] font-mono text-slate-500">{sugg ? `from ${sugg.stats.flaggedPosts} flagged / ${sugg.stats.normalPosts} other posts` : ''}</span>
            </header>
            <p className="mb-2 text-[10px] text-slate-500">
              Words that keep turning up in flagged posts but rarely elsewhere, or in posts that share a phone/UPI with flagged ones. Nothing is added until an officer approves it.
            </p>
            <ul className="space-y-1">
              {(sugg?.suggestions ?? []).slice(0, 15).map((s) => (
                <li key={s.term} className="flex flex-wrap items-center gap-1.5 rounded border border-white/[0.06] px-2 py-1 text-[11px]">
                  <span className="font-mono text-yellow-200">{s.term}</span>
                  <span className="text-[9px] text-slate-500">{s.why}{s.suggestedCategory ? ` · looks like ${CATEGORY_LABEL[s.suggestedCategory] ?? s.suggestedCategory}` : ''}</span>
                  <div className="ml-auto flex gap-1">
                    <button
                      onClick={() => addKeyword(s.term, s.suggestedCategory ?? category, 'STRONG', 'SUGGESTION')}
                      disabled={!!busy || !canManage}
                      title={rankHint ?? `Add as a STRONG ${s.suggestedCategory ?? category} keyword`}
                      className={`${smallBtn} border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10`}
                    >
                      <Check className="h-3 w-3" /> ADD
                    </button>
                    <button onClick={() => dismiss(s.term)} disabled={!!busy} className={`${smallBtn} border-white/10 text-slate-500 hover:text-white`} title="Not slang; hide it">
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                </li>
              ))}
              {sugg && sugg.suggestions.length === 0 && <li className="text-[11px] text-slate-500">No new candidates in the current data.</li>}
            </ul>
            {sugg && sugg.missedPosts.length > 0 && (
              <>
                <h3 className="mt-3 mb-1 text-xs font-semibold text-amber-200">Possibly missed messages ({sugg.stats.missedPosts})</h3>
                <p className="mb-1 text-[10px] text-slate-500">Not flagged by the rules, but they share an identifier with flagged posts or come from a channel with flagged posts. Read them for new code words.</p>
                <ul className="max-h-48 space-y-0.5 overflow-y-auto text-[10px] font-mono text-slate-400">
                  {sugg.missedPosts.map((m) => (
                    <li key={m.postId}>
                      <button className="text-left hover:text-white" onClick={() => onOpenPost(m.postId)}>
                        <span className="text-cyan-300">{m.channel}</span> {m.sharedIdentifiers.length ? <span className="text-amber-300">[{m.sharedIdentifiers.join(', ')}]</span> : null} {m.excerpt.slice(0, 100)}…
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
