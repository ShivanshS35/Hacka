import React, { useState } from 'react';
import { Search, Upload, AlertCircle, Clock, Eye, Radio, Sparkles, Network } from 'lucide-react';
import { hasNoDistrict, suggestDistrict } from '../utils/suggestDistrict';
import { InterceptPost, CrimeCategory } from '../types';
import { sound } from '../utils/audio';
import { renderHighlightedText, formatIST } from '../utils/highlightIdentifiers';
import { PlatformBadge, DirectionBadge, StatusBadge } from './MetaBadges';

interface LiveInterceptFeedProps {
  posts: InterceptPost[];
  selectedPost: InterceptPost | null;
  onSelectPost: (post: InterceptPost) => void;
  onExploreTopology?: (post: InterceptPost) => void;
  activeCategory: CrimeCategory | 'ALL';
  onSelectCategory: (cat: CrimeCategory | 'ALL') => void;
  onOpenUploadModal: () => void;
  /** Show only posts that name no district (set by the map's "no district" badge). */
  noDistrictOnly?: boolean;
  onClearNoDistrict?: () => void;
}

/** Short note on why the AI did not classify a post (only shown when a key is saved). */
function aiNote(status?: string | null): string {
  switch (status) {
    case 'ai_says_none': return ' · AI: not illegal trade';
    case 'ai_cleared': return ' · AI: cleared (keyword false alarm)';
    case 'ai_low_confidence': return ' · AI: unsure';
    case 'http_429': return ' · AI: rate limited';
    case 'http_401': case 'http_403': return ' · AI: key rejected';
    case 'http_404': return ' · AI: model unavailable';
    case 'network': case 'bad_reply': case 'budget': return ' · AI: unavailable';
    default: return '';
  }
}

export const LiveInterceptFeed: React.FC<LiveInterceptFeedProps> = ({
  posts,
  selectedPost,
  onSelectPost,
  onExploreTopology,
  activeCategory,
  onSelectCategory,
  onOpenUploadModal,
  noDistrictOnly = false,
  onClearNoDistrict,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [minConfidence, setMinConfidence] = useState(0.7);
  // "newest" keeps arrival order; "score" puts the highest confidence first
  const [sortBy, setSortBy] = useState<'newest' | 'score'>('newest');
  // identical ad text (same SHA-256) is shown once with a copy count
  const [groupCopies, setGroupCopies] = useState(true);   // 70% = the backend's flag threshold, so every flagged post shows by default

  const categories: (CrimeCategory | 'ALL')[] = [
    'ALL',
    'DRUGS',
    'ARMS',
    'DOCUMENTS',
    'FINANCIAL',
  ];

  // Filter posts based on category, search, and confidence
  const filteredPosts = posts.filter((post) => {
    if (noDistrictOnly && !hasNoDistrict(post)) return false;
    if (activeCategory !== 'ALL' && !post.categories.includes(activeCategory)) {
      return false;
    }
    if (post.confidence < minConfidence) {
      return false;
    }
    if (searchQuery.trim() !== '') {
      const q = searchQuery.toLowerCase();
      const matchText = post.rawText.toLowerCase().includes(q);
      const matchChannel = post.channel.toLowerCase().includes(q);
      const matchDistrict = post.districtName.toLowerCase().includes(q);
      const matchEntity = [
        ...post.entities.phones,
        ...post.entities.upis,
        ...post.entities.handles,
        ...post.entities.wallets,
      ].some((e) => e.toLowerCase().includes(q));

      if (!matchText && !matchChannel && !matchDistrict && !matchEntity) {
        return false;
      }
    }
    return true;
  });

  // One card per distinct ad text (newest copy shown), with how many copies and channels it has.
  const shownPosts = (() => {
    let rows: { post: InterceptPost; copies: number; channels: number }[];
    if (groupCopies) {
      const groups = new Map<string, { post: InterceptPost; copies: number; channelSet: Set<string> }>();
      for (const post of filteredPosts) {
        const key = post.sha256 || post.rawText;
        const g = groups.get(key);
        if (g) {
          g.copies += 1;
          g.channelSet.add(post.channel);
        } else {
          groups.set(key, { post, copies: 1, channelSet: new Set([post.channel]) });
        }
      }
      rows = [...groups.values()].map((g) => ({ post: g.post, copies: g.copies, channels: g.channelSet.size }));
    } else {
      rows = filteredPosts.map((post) => ({ post, copies: 1, channels: 1 }));
    }
    if (sortBy === 'score') rows = [...rows].sort((a, b) => b.post.confidence - a.post.confidence);
    return rows;
  })();

  const getCategoryDot = (cat: CrimeCategory) => {
    switch (cat) {
      case 'DRUGS':
        return 'bg-rose-400';
      case 'ARMS':
        return 'bg-amber-400';
      case 'DOCUMENTS':
        return 'bg-violet-400';
      case 'FINANCIAL':
        return 'bg-emerald-400';
    }
  };

  const sourceLabel = (source?: InterceptPost['sourceType']) => ({
    TELEGRAM_API: 'Telegram API',
    LIVE_TELEGRAM_PREVIEW: 'Telegram preview',
    ANALYST_SUBMISSION: 'Analyst submission',
    UPLOADED_DATASET: 'Uploaded dataset',
    UPLOADED_IMAGE: 'Uploaded image',
    SYNTHETIC_DEMO: 'Synthetic demo',
    LOCAL_ANALYSIS: 'Local analysis',
    LEGACY_UNKNOWN: 'Legacy source unknown',
    DEMO: 'Synthetic demo',
  }[source || 'DEMO']);

  const [copiedChip, setCopiedChip] = useState<string | null>(null);
  const copyIdentifier = (e: React.MouseEvent, chipKey: string, value: string) => {
    e.stopPropagation();
    sound.playClick();
    try {
      void navigator.clipboard?.writeText(value);
    } catch {
      /* clipboard unavailable (insecure context) — chip still shows state */
    }
    setCopiedChip(chipKey);
    setTimeout(() => setCopiedChip((prev) => (prev === chipKey ? null : prev)), 1500);
  };

  return (
    <div className="h-full bg-[#070A10] border-r border-white/[0.07] flex flex-col select-none">
      {/* Refined Panel Header (Palantir/Linear style) */}
      <div className="p-4 border-b border-white/[0.07] bg-[#0C101A]/60 backdrop-blur-md space-y-3.5">
        {noDistrictOnly && (
          <button
            type="button"
            onClick={onClearNoDistrict}
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-2.5 py-1.5 text-left font-mono text-[10px] text-amber-200 hover:bg-amber-400/15"
            title="Show all posts again"
          >
            <span>Showing only flagged posts that name no district · dashed tags = suggested district</span>
            <span aria-hidden className="text-amber-100">✕</span>
          </button>
        )}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse shadow-[0_0_8px_rgba(34,211,238,0.5)]" />
            <span className="font-sans font-semibold text-xs text-slate-200 tracking-wide uppercase">
              Signals Feed
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono font-medium text-slate-400 bg-white/[0.04] border border-white/[0.06] px-2 py-0.5 rounded-full">
              {groupCopies && shownPosts.length !== filteredPosts.length
                ? `${shownPosts.length} ads · ${filteredPosts.length} posts`
                : `${filteredPosts.length} active`}
            </span>
          </div>
        </div>

        {/* Minimal Actions Bar */}
        <div className="flex items-center gap-2">

          <button
            onClick={() => {
              sound.playClick();
              onOpenUploadModal();
            }}
            className="py-1.5 px-3 bg-white/[0.02] hover:bg-white/[0.05] border border-white/[0.06] text-slate-300 hover:text-white rounded-lg text-xs font-sans font-medium flex items-center gap-1.5 transition-colors"
          >
            <Upload className="w-3.5 h-3.5 text-slate-400" />
            <span>Import</span>
          </button>
        </div>

        {/* Sleek Search Bar */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search channels, identifiers, keywords..."
            className="w-full bg-white/[0.02] border border-white/[0.08] rounded-lg pl-8 pr-3 py-1.5 text-slate-200 placeholder-slate-500 text-xs focus:outline-none focus:border-cyan-500/50 transition-colors"
          />
        </div>

        {/* Sleek Underline / Minimal Ghost Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => {
                sound.playClick();
                onSelectCategory(cat);
              }}
              className={`px-2.5 py-1 rounded-md text-[11px] font-sans font-medium transition-all ${
                activeCategory === cat
                  ? 'bg-white/[0.08] text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.03]'
              }`}
            >
              {cat === 'ALL'
                ? 'All'
                : cat === 'DOCUMENTS'
                ? 'Docs'
                : cat.charAt(0) + cat.slice(1).toLowerCase()}
            </button>
          ))}
        </div>

        {/* Clean Confidence Threshold Slider */}
        <div className="pt-0.5 flex items-center justify-between text-[11px] font-sans text-slate-400">
          <span className="text-[10px] uppercase tracking-wider text-slate-500">
            Confidence Floor
          </span>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min="0"
              max="0.99"
              step="0.01"
              value={minConfidence}
              onChange={(e) => setMinConfidence(parseFloat(e.target.value))}
              className="w-20 h-1 bg-white/[0.08] rounded-lg appearance-none cursor-pointer accent-cyan-400"
            />
            <span className="font-mono text-cyan-400 text-xs font-semibold">
              {(minConfidence * 100).toFixed(0)}%
            </span>
          </div>
        </div>

        {/* Sort order and copy grouping */}
        <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
          <div className="flex items-center gap-1" role="group" aria-label="Sort feed">
            <span className="uppercase tracking-wider text-slate-500 mr-1">Sort</span>
            {(['newest', 'score'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setSortBy(k)}
                aria-pressed={sortBy === k}
                className={`px-2 py-0.5 rounded-md border transition-colors ${
                  sortBy === k ? 'border-cyan-400/50 bg-cyan-400/10 text-cyan-200' : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
                }`}
              >
                {k === 'newest' ? 'Newest' : 'Highest %'}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-slate-400 cursor-pointer" title="Show identical ad text once, with how many copies were posted">
            <input type="checkbox" checked={groupCopies} onChange={(e) => setGroupCopies(e.target.checked)} className="accent-cyan-400" />
            Group copies
          </label>
        </div>
      </div>

      {/* Intercepts List Container (Linear/Palantir clean cards) */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 pb-[calc(var(--dock-clearance,0px)+12px)] space-y-2.5">
        {shownPosts.length === 0 ? (
          <div className="py-16 text-center text-slate-500">
            <AlertCircle className="w-6 h-6 mx-auto mb-2 opacity-40 text-slate-400" />
            <p className="text-xs font-sans">No signals matching current criteria.</p>
          </div>
        ) : (
          shownPosts.map(({ post, copies, channels }) => {
            const isSelected = selectedPost?.id === post.id;
            return (
              <div
                key={post.id}
                onClick={() => {
                  sound.playClick();
                  onSelectPost(post);
                }}
                className={`p-3.5 rounded-xl border transition-all cursor-pointer min-w-0 overflow-hidden ${
                  isSelected
                    ? 'bg-white/[0.05] border-cyan-500/40 shadow-lg shadow-cyan-950/20'
                    : 'bg-white/[0.02] border-white/[0.06] hover:bg-white/[0.04] hover:border-white/[0.12]'
                }`}
              >
                {/* Post Header: Channel, Category Indicator, Confidence */}
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 mb-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="font-mono font-medium text-xs text-slate-200 truncate max-w-full">
                      {post.channel}
                    </span>
                    <span className="text-[10px] text-slate-500 whitespace-nowrap">
                      · {post.districtName}
                    </span>
                    {(() => {
                      const hint = suggestDistrict(post, posts);
                      return hint ? (
                        <span
                          className="rounded border border-dashed border-amber-400/50 px-1.5 py-px text-[9px] font-mono text-amber-200/90 whitespace-nowrap"
                          title={`Suggestion only, not confirmed and not shown on the map: ${hint.posts} linked post${hint.posts === 1 ? '' : 's'} (${hint.via}) name ${hint.districtName}.`}
                        >
                          probably {hint.districtName} ({hint.via}, {hint.posts} post{hint.posts === 1 ? '' : 's'})
                        </span>
                      ) : null;
                    })()}
                    <PlatformBadge platform={post.platform} />
                    <DirectionBadge direction={post.direction} />
                    {copies > 1 && (
                      <span
                        className="rounded border border-violet-400/40 bg-violet-400/10 px-1.5 py-px text-[9px] font-mono text-violet-200 whitespace-nowrap"
                        title="The same ad text was posted this many times; untick 'Group copies' to see each one"
                      >
                        ×{copies} copies · {channels} channel{channels === 1 ? '' : 's'}
                      </span>
                    )}
                    <StatusBadge status={post.analystStatus} />
                  </div>

                  <div className="flex items-center gap-2 shrink-0 ml-auto">
                    {post.categories.length === 0 && (
                      <span className="text-[10px] text-slate-500" title={post.aiReason || undefined}>
                        Unclassified{aiNote(post.aiStatus)}
                      </span>
                    )}
                    {post.categories.map((c) => (
                      <span key={c} className="flex items-center gap-1 text-[10px] font-sans text-slate-400">
                        <span className={`w-1.5 h-1.5 rounded-full ${getCategoryDot(c)}`} />
                        <span>{c === 'DOCUMENTS' ? 'Docs' : c.charAt(0) + c.slice(1).toLowerCase()}</span>
                      </span>
                    ))}
                    {post.aiAssisted && (
                      <span
                        title={post.aiReason ? `AI-assisted: ${post.aiReason}` : 'AI-assisted classification'}
                        className="font-mono text-[9px] text-violet-300 bg-violet-950/40 border border-violet-500/30 px-1.5 rounded"
                      >
                        AI
                      </span>
                    )}
                    <span className="font-mono text-[10px] text-cyan-400/90 font-semibold bg-cyan-950/40 border border-cyan-500/20 px-1.5 py-0.2 rounded">
                      {(post.confidence * 100).toFixed(0)}%
                    </span>
                  </div>
                </div>

                {/* Raw Text with Subtle Highlight */}
                <p className="text-slate-300 font-sans text-xs leading-relaxed mb-2.5 break-words [overflow-wrap:anywhere]">
                  "{renderHighlightedText(post.rawText, post.matchedSlang, post.entities)}"
                </p>

                {/* Extracted identifiers: click any chip to copy the full value */}
                <div className="flex flex-wrap gap-1.5 mb-2.5">
                  {(
                    [
                      ['UPI', post.entities.upis, 'text-cyan-300'],
                      ['TEL', post.entities.phones, 'text-amber-300'],
                      ['CRYPTO', post.entities.wallets, 'text-purple-300'],
                      ['BANK', post.entities.bankAccounts, 'text-emerald-300'],
                      ['IFSC', post.entities.ifscCodes || [], 'text-emerald-300'],
                      ['TG', post.entities.handles, 'text-sky-300'],
                    ] as [string, string[], string][]
                  ).flatMap(([label, list, color]) =>
                    list.map((value) => {
                      const chipKey = `${post.id}:${label}:${value}`;
                      const copied = copiedChip === chipKey;
                      return (
                        <button
                          key={chipKey}
                          type="button"
                          title={copied ? 'Copied' : `Copy ${value}`}
                          onClick={(e) => copyIdentifier(e, chipKey, value)}
                          className="bg-white/[0.03] hover:bg-white/[0.08] text-slate-300 border border-white/[0.06] px-2 py-0.5 rounded font-mono text-[10px] max-w-full text-left transition-colors"
                        >
                          {label}:{' '}
                          <span className={`${color} font-medium break-all`}>
                            {copied ? 'copied ✓' : value.length > 22 ? `${value.slice(0, 10)}…${value.slice(-6)}` : value}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Footer Telemetry */}
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 text-[10px] text-slate-500 pt-2 border-t border-white/[0.04] font-mono min-w-0">
                  <span className="flex items-center gap-1 shrink-0">
                    <Clock className="w-3 h-3 text-slate-600" />
                    <span className="whitespace-nowrap">{formatIST(post.timestamp, false)}</span>
                  </span>
                  
                  {onExploreTopology && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        sound.playClick();
                        onExploreTopology(post);
                      }}
                      className="flex items-center gap-1 shrink-0 whitespace-nowrap text-[10px] font-mono text-cyan-400 hover:text-cyan-300 hover:bg-cyan-950/60 px-2 py-0.5 rounded border border-cyan-500/30 transition-all shadow-[0_0_8px_rgba(0,229,255,0.15)]"
                      title="Inspect 3D Entity Topology for this case"
                    >
                      <Network className="w-2.5 h-2.5 text-cyan-400" />
                      <span>3D TOPOLOGY</span>
                    </button>
                  )}

                  <span
                    className="basis-full min-w-0 truncate text-slate-400 font-sans text-[10px]"
                    title={`${sourceLabel(post.sourceType)}${post.sourceReference ? ` · ${post.sourceReference}` : ''}`}
                  >
                    {sourceLabel(post.sourceType)}{post.sourceReference ? ` · ${post.sourceReference.slice(0, 32)}` : ''} · SHA-256 text digest
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
