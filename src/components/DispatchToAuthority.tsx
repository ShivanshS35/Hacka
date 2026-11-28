import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Mail, Send, ShieldAlert, X } from 'lucide-react';
import { InterceptPost } from '../types';
import { prahariApi, type DispatchResult } from '../services/api';
import { getOfficer, hasRank, subscribeAccessToken } from '../services/accessToken';
import { buildDossierPDF, generateDossierPDF } from '../utils/pdfGenerator';
import { collectReportContext } from '../utils/reportContext';
import { sound } from '../utils/audio';

/** Demo presets. These go nowhere unless the server has SMTP configured (otherwise the dispatch is simulated). */
const PRESETS = [
  { role: 'SP Cyber Crime HQ', email: 'sp.cybercell@police.rajasthan.gov.in' },
  { role: 'SHO Cyber Police Station', email: 'sho.cyber@police.rajasthan.gov.in' },
  { role: 'State Nodal Officer (I4C)', email: 'nodal.r4c@police.rajasthan.gov.in' },
];
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

type Outcome =
  | { kind: 'sent'; result: DispatchResult }
  | { kind: 'error'; message: string }
  | { kind: 'offline'; mailto: string; filename: string };

/** Panel next to the PDF export: generate the Section 63 draft and e-mail it to a higher authority in one click. */
export const DispatchToAuthority: React.FC<{ post: InterceptPost; onClose: () => void }> = ({ post, onClose }) => {
  const [officer, setOfficer] = useState(getOfficer());
  const [preset, setPreset] = useState(0);
  const [customEmail, setCustomEmail] = useState('');
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  useEffect(() => subscribeAccessToken(() => setOfficer(getOfficer())), []);
  useEffect(() => setOutcome(null), [post.id]);

  const custom = preset === -1;
  const recipientEmail = custom ? customEmail.trim() : PRESETS[preset].email;
  const recipientRole = custom ? 'Custom recipient' : PRESETS[preset].role;
  const allowed = hasRank(officer, 'INSPECTOR');
  const emailOk = EMAIL_RE.test(recipientEmail);

  const send = async () => {
    sound.playMechanicalClick();
    setOutcome(null);
    setBusy('Generating Section 63 report…');
    const context = await collectReportContext(post);
    const pdf = buildDossierPDF(post, { ...context, download: false });
    setBusy('Dispatching to authority…');
    const out = await prahariApi.dispatchDossierEmail(post.id, {
      recipientEmail,
      recipientRole,
      remarks: remarks.trim() || undefined,
      pdfBase64: pdf.base64,
      filename: pdf.filename,
    });
    setBusy(null);
    if (out.ok && out.result) {
      sound.playSuccessChime();
      setOutcome({ kind: 'sent', result: out.result });
    } else if (out.offline) {
      // Backend unreachable: hand the officer a ready-made e-mail and the file to attach by hand.
      generateDossierPDF(post, context);
      const subject = `[PRAHARI] Evidence ${post.id} | ${post.districtName} | Section 63 draft`;
      const body = [
        `To: ${recipientRole}`,
        '',
        `Case/post: ${post.id}`,
        `District: ${post.districtName}`,
        `Channel: ${post.channel} (${post.platform || 'UNKNOWN'})`,
        `Content SHA-256: ${post.sha256}`,
        remarks.trim() ? `Remarks: ${remarks.trim()}` : '',
        '',
        `Please find attached ${pdf.filename} (downloaded separately; attach it before sending).`,
      ].join('\n');
      setOutcome({
        kind: 'offline',
        filename: pdf.filename,
        mailto: `mailto:${encodeURIComponent(recipientEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`,
      });
    } else {
      setOutcome({ kind: 'error', message: out.error || 'Dispatch failed' });
    }
  };

  return (
    <div className="absolute right-3 top-14 z-40 w-[min(420px,calc(100vw-24px))] rounded-xl border border-amber-500/30 bg-[#140D08]/95 p-4 text-amber-50 shadow-[0_20px_60px_rgba(0,0,0,0.7)] backdrop-blur" role="dialog" aria-label="Direct dispatch to authority">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Mail className="h-4 w-4 text-amber-300" aria-hidden />
          <h3 className="font-mono text-[12px] font-bold tracking-[0.14em]">DIRECT DISPATCH TO AUTHORITY</h3>
        </div>
        <button type="button" onClick={onClose} className="rounded p-1 text-amber-200/50 hover:text-amber-100" aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>

      <p className="mb-2 font-mono text-[10px] text-amber-200/60">
        Sends the Section 63 BSA draft report for <span className="text-amber-200">{post.id}</span> as a PDF attachment.
      </p>

      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((p, i) => (
          <button
            key={p.email}
            type="button"
            onClick={() => setPreset(i)}
            title={`${p.email} (demo preset)`}
            className={`rounded-full border px-2.5 py-1 font-mono text-[10px] transition-colors ${
              preset === i ? 'border-amber-400 bg-amber-500/20 text-amber-100' : 'border-amber-500/20 text-amber-200/70 hover:border-amber-400/60'
            }`}
          >
            {p.role}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setPreset(-1)}
          className={`rounded-full border px-2.5 py-1 font-mono text-[10px] transition-colors ${
            custom ? 'border-amber-400 bg-amber-500/20 text-amber-100' : 'border-amber-500/20 text-amber-200/70 hover:border-amber-400/60'
          }`}
        >
          Custom…
        </button>
      </div>

      {custom ? (
        <input
          value={customEmail}
          onChange={(e) => setCustomEmail(e.target.value)}
          placeholder="officer@police.rajasthan.gov.in"
          type="email"
          spellCheck={false}
          className="mt-2 w-full rounded-md border border-amber-500/25 bg-black/40 px-2.5 py-1.5 font-mono text-[12px] text-amber-50 placeholder:text-amber-200/30 focus:border-amber-400 focus:outline-none"
        />
      ) : (
        <p className="mt-2 font-mono text-[10px] text-amber-200/50">
          To: <span className="text-amber-100">{recipientEmail}</span> <span className="text-amber-200/40">(demo preset)</span>
        </p>
      )}

      <textarea
        value={remarks}
        onChange={(e) => setRemarks(e.target.value)}
        maxLength={1000}
        rows={2}
        placeholder="Remarks (optional), e.g. request account freeze under Sec 106 BNSS"
        className="mt-2 w-full resize-none rounded-md border border-amber-500/25 bg-black/40 px-2.5 py-1.5 font-mono text-[11px] text-amber-50 placeholder:text-amber-200/30 focus:border-amber-400 focus:outline-none"
      />

      <button
        type="button"
        onClick={send}
        disabled={!!busy || !allowed || !emailOk}
        title={!allowed ? `Needs INSPECTOR rank or above (you are ${officer?.rank ?? 'not signed in'})` : !emailOk ? 'Enter a valid e-mail address' : undefined}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-md bg-gradient-to-r from-red-700 to-rose-700 py-2 font-mono text-[11px] font-bold tracking-[0.14em] text-white shadow-[0_0_15px_rgba(220,38,38,0.35)] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
        {busy ?? 'SEND EVIDENCE TO AUTHORITY'}
      </button>
      {!allowed && (
        <p className="mt-1.5 font-mono text-[10px] text-amber-300/80">
          Dispatch needs INSPECTOR rank or above. {officer ? `You are signed in as ${officer.rank}.` : 'Sign in first.'}
        </p>
      )}

      {outcome?.kind === 'sent' && (
        <div
          className={`mt-3 rounded-lg border p-2.5 font-mono text-[10px] leading-relaxed ${
            outcome.result.mode === 'smtp' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100' : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-100'
          }`}
          role="status"
        >
          <div className="mb-1 flex items-center gap-1.5 font-bold">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
            {outcome.result.mode === 'smtp' ? 'SENT VIA SMTP' : 'SIMULATED DEMO MODE: NOT ACTUALLY E-MAILED'}
          </div>
          <div>To: {outcome.result.recipientRole} &lt;{outcome.result.recipientEmail}&gt;</div>
          <div>At: {new Date(outcome.result.dispatchedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</div>
          <div>Case: {outcome.result.caseId} · PDF {(outcome.result.pdfBytes / 1024).toFixed(1)} KB</div>
          <div className="break-all">PDF SHA-256: {outcome.result.pdfSha256}</div>
          <div className="mt-1 opacity-70">{outcome.result.message} Recorded in the audit log as DISPATCH_EVIDENCE.</div>
        </div>
      )}
      {outcome?.kind === 'error' && (
        <div className="mt-3 flex gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 font-mono text-[10px] text-rose-100" role="alert">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {outcome.message}
        </div>
      )}
      {outcome?.kind === 'offline' && (
        <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 font-mono text-[10px] text-amber-100" role="alert">
          Backend not reachable, so nothing was sent or logged. {outcome.filename} was downloaded;{' '}
          <a href={outcome.mailto} className="underline hover:text-white">open an e-mail draft</a> and attach it.
        </div>
      )}
    </div>
  );
};
