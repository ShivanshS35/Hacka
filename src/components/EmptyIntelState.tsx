import React from 'react';
import { Inbox, Radar, Upload } from 'lucide-react';

/** Shown instead of a view that needs collected posts when none exist yet (no sample data is invented). */
export const EmptyIntelState: React.FC<{ title: string; onImport: () => void; onWatchlist: () => void }> = ({ title, onImport, onWatchlist }) => (
  <div className="flex h-full w-full items-center justify-center bg-[#070A10] p-6">
    <div className="max-w-md text-center">
      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-[#0C101A]">
        <Inbox className="h-5 w-5 text-slate-400" aria-hidden />
      </div>
      <h2 className="font-mono text-sm tracking-[0.2em] text-white">{title}</h2>
      <p className="mt-2 text-sm leading-relaxed text-slate-400">
        No intercepts collected yet. Import a dataset or track Telegram channels, and real posts will appear here.
      </p>
      <div className="mt-5 flex justify-center gap-2">
        <button onClick={onImport} className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-300 focus-visible:ring-2 focus-visible:ring-cyan-300">
          <Upload className="h-3.5 w-3.5" aria-hidden /> Import intel
        </button>
        <button onClick={onWatchlist} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/[0.05] focus-visible:ring-2 focus-visible:ring-cyan-300">
          <Radar className="h-3.5 w-3.5" aria-hidden /> Open watchlist
        </button>
      </div>
    </div>
  </div>
);
