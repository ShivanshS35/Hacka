import React, { useState } from 'react';
import { Check, ChevronDown, Plus, X } from 'lucide-react';
import type { CustomKeyword, KeywordStrength, KeywordSuggestions, RetroHunt } from '../../services/api';
import { input, label } from './shared';

const CATEGORY_LABEL: Record<string, string> = { DRUGS: 'Drugs', ARMS: 'Arms', DOCUMENTS: 'Fake docs', FINANCIAL: 'Mule / financial' };
const STRENGTH_LABEL: Record<KeywordStrength, string> = { ALWAYS: 'Always flag', STRONG: 'Strong', WEAK: 'Weak' };
const CAT_TONE: Record<string, string> = {
  DRUGS: 'border-cyan-400/40 text-cyan-200',
  ARMS: 'border-rose-400/40 text-rose-200',
  DOCUMENTS: 'border-violet-400/40 text-violet-200',
  FINANCIAL: 'border-amber-400/40 text-amber-200',
};

/** Officer keywords (chips) and suggested new slang (one line each). */
export const KeywordsPanel: React.FC<{
  kw: { keywords: CustomKeyword[]; categories: string[]; strengths: Record<KeywordStrength, string> } | null;
  sugg: KeywordSuggestions | null;
  retro: RetroHunt | null;
  busy: string | null;
  canManage: boolean;
  rankHint?: string;
  onAdd: (term: string, category: string, strength: KeywordStrength, note: string, source: 'OFFICER' | 'SUGGESTION') => Promise<boolean>;
  onRemove: (k: CustomKeyword) => void;
  onDismiss: (term: string) => void;
  onCloseRetro: () => void;
  onOpenPost: (postId: string) => void;
}> = ({ kw, sugg, retro, busy, canManage, rankHint, onAdd, onRemove, onDismiss, onCloseRetro, onOpenPost }) => {
  const [term, setTerm] = useState('');
  const [category, setCategory] = useState('DRUGS');
  const [strength, setStrength] = useState<KeywordStrength>('STRONG');
  const [note, setNote] = useState('');
  const [showMissed, setShowMissed] = useState(false);
  const active = (kw?.keywords ?? []).filter((k) => k.active);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!term.trim()) return;
    if (await onAdd(term, category, strength, note, 'OFFICER')) {
      setTerm('');
      setNote('');
    }
  };

  return (
    <div className="space-y-3">
      <section className="rounded-2xl border border-white/[0.07] bg-[#0C101A] p-3" aria-label="Officer keywords">
        <div className="mb-2 flex items-center gap-2">
          <span className={label}>Keywords</span>
          <span className="font-mono text-[10px] text-slate-600">{active.length} added by officers · built-in slang always on</span>
        </div>
        <form onSubmit={submit} className="flex flex-wrap gap-1.5">
          <input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="new code word" maxLength={60} aria-label="New keyword" className={`${input} min-w-[120px] flex-1`} />
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category" className={input}>
            {(kw?.categories ?? ['DRUGS', 'ARMS', 'DOCUMENTS', 'FINANCIAL']).map((c) => (
              <option key={c} value={c}>{CATEGORY_LABEL[c] ?? c}</option>
            ))}
          </select>
          <select value={strength} onChange={(e) => setStrength(e.target.value as KeywordStrength)} aria-label="Strength" title={kw?.strengths[strength]} className={input}>
            {(['ALWAYS', 'STRONG', 'WEAK'] as const).map((s) => (
              <option key={s} value={s}>{STRENGTH_LABEL[s]}</option>
            ))}
          </select>
          <button type="submit" disabled={!term.trim() || !!busy || !canManage} title={rankHint ?? kw?.strengths[strength]} aria-label="Add keyword" className="inline-flex items-center gap-1 rounded-md border border-cyan-400/40 px-2.5 font-mono text-[10px] text-cyan-200 hover:bg-cyan-400/10 focus-visible:ring-2 focus-visible:ring-cyan-400/60 disabled:cursor-not-allowed disabled:opacity-40">
            <Plus className="h-3 w-3" aria-hidden /> ADD
          </button>
          {term.trim() && (
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="where you learnt it (optional)" maxLength={300} aria-label="Source note" className={`${input} w-full`} />
          )}
        </form>

        {retro && (
          <div className="mt-2 rounded-xl border border-cyan-400/25 bg-cyan-400/[0.05] p-2 text-[11px]">
            <div className="flex items-start justify-between gap-2">
              <span className="text-cyan-100">
                <b>{retro.term}</b> is in {retro.matches} earlier post{retro.matches === 1 ? '' : 's'}
                {retro.previouslyUnflagged ? <span className="text-amber-200"> · {retro.previouslyUnflagged} were missed before</span> : null}
              </span>
              <button onClick={onCloseRetro} aria-label="Close" className="rounded p-0.5 text-slate-400 hover:text-white focus-visible:ring-2 focus-visible:ring-cyan-400/60">
                <X className="h-3 w-3" />
              </button>
            </div>
            {retro.sample.length > 0 && (
              <ul className="mt-1 max-h-24 space-y-0.5 overflow-y-auto font-mono text-[10px] text-slate-400">
                {retro.sample.slice(0, 8).map((m) => (
                  <li key={m.postId}>
                    <button className="truncate text-left hover:text-white" onClick={() => onOpenPost(m.postId)}>
                      <span className={m.flagged ? 'text-rose-300' : 'text-amber-300'}>{m.flagged ? '●' : '○'}</span> {m.channel}: {m.excerpt.slice(0, 70)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="mt-2 flex flex-wrap gap-1.5">
          {active.map((k) => (
            <span key={k.id} className={`group inline-flex items-center gap-1 rounded-full border bg-black/20 py-0.5 pl-2.5 pr-1 font-mono text-[11px] ${CAT_TONE[k.category] ?? 'border-white/15 text-slate-200'}`} title={`${CATEGORY_LABEL[k.category] ?? k.category} · ${STRENGTH_LABEL[k.strength]} · by ${k.addedBy}`}>
              {k.term}
              <span className="text-[9px] opacity-60">{k.strength === 'ALWAYS' ? '!' : k.strength === 'WEAK' ? '~' : ''}</span>
              <button onClick={() => onRemove(k)} disabled={!!busy || !canManage} aria-label={`Remove keyword ${k.term}`} title={rankHint ?? 'Remove'} className="rounded-full p-0.5 opacity-50 hover:bg-white/10 hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-cyan-400/60 disabled:cursor-not-allowed">
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-white/[0.07] bg-[#0C101A] p-3" aria-label="Possible new slang">
        <div className="mb-2 flex items-center gap-2">
          <span className={label}>Possible new slang</span>
          <span className="font-mono text-[10px] text-slate-600" title="Words much more common in flagged posts than in other posts, or found in posts linked to flagged ones. Nothing is added until an officer approves it.">
            ⓘ learned from {sugg?.stats.flaggedPosts ?? 0} flagged posts
          </span>
        </div>
        <ul className="space-y-0.5">
          {(sugg?.suggestions ?? []).slice(0, 12).map((s) => (
            <li key={s.term} className="group flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-white/[0.03]" title={s.why}>
              <span className="font-mono text-xs text-yellow-100">{s.term}</span>
              <span className="truncate text-[10px] text-slate-500">
                {s.flaggedPosts ? `${s.flaggedPosts} flagged` : `${s.missedPosts} missed`}
                {s.suggestedCategory ? ` · ${CATEGORY_LABEL[s.suggestedCategory] ?? s.suggestedCategory}` : ''}
              </span>
              <span className="ml-auto flex shrink-0 gap-1">
                <button onClick={() => onAdd(s.term, s.suggestedCategory ?? 'DRUGS', 'STRONG', '', 'SUGGESTION')} disabled={!!busy || !canManage} aria-label={`Add ${s.term} as a keyword`} title={rankHint ?? 'Add as a strong keyword'} className="rounded-md border border-emerald-500/40 p-1 text-emerald-300 hover:bg-emerald-500/10 focus-visible:ring-2 focus-visible:ring-emerald-400/60 disabled:cursor-not-allowed disabled:opacity-30">
                  <Check className="h-3 w-3" />
                </button>
                <button onClick={() => onDismiss(s.term)} disabled={!!busy} aria-label={`Dismiss ${s.term}`} title="Not slang" className="rounded-md border border-white/10 p-1 text-slate-500 hover:text-white focus-visible:ring-2 focus-visible:ring-cyan-400/60 disabled:opacity-30">
                  <X className="h-3 w-3" />
                </button>
              </span>
            </li>
          ))}
          {sugg && sugg.suggestions.length === 0 && <li className="px-1.5 py-2 text-xs text-slate-500">Nothing new in the current data.</li>}
        </ul>
        {sugg && sugg.missedPosts.length > 0 && (
          <div className="mt-2 border-t border-white/[0.05] pt-2">
            <button onClick={() => setShowMissed((v) => !v)} aria-expanded={showMissed} className="inline-flex items-center gap-1 font-mono text-[10px] text-amber-200/80 hover:text-amber-100 focus-visible:ring-2 focus-visible:ring-amber-400/60 rounded">
              <ChevronDown className={`h-3 w-3 transition-transform ${showMissed ? 'rotate-180' : ''}`} aria-hidden /> {sugg.stats.missedPosts} possibly missed posts
            </button>
            {showMissed && (
              <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto font-mono text-[10px] text-slate-400">
                {sugg.missedPosts.map((m) => (
                  <li key={m.postId}>
                    <button className="w-full truncate text-left hover:text-white" onClick={() => onOpenPost(m.postId)}>
                      <span className="text-cyan-300">{m.channel}</span> {m.excerpt.slice(0, 80)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
