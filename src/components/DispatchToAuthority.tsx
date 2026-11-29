import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ExternalLink, Loader2, Mail, Send, ShieldAlert, X } from 'lucide-react';
import { InterceptPost } from '../types';
import { prahariApi, type DispatchResult } from '../services/api';
import { getOfficer, hasRank, subscribeAccessToken } from '../services/accessToken';
import { buildDossierPDF, generateDossierPDF } from '../utils/pdfGenerator';
import { collectReportContext } from '../utils/reportContext';
import { sound } from '../utils/audio';

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

type Outcome =
  | { kind: 'sent'; result: DispatchResult }
  | { kind: 'error'; message: string }
  | { kind: 'offline'; filename: string };

// Capture time for the e-mail: IST from the stored UTC time, else the display timestamp.
function capturedAt(post: InterceptPost): string {
  const t = post.capturedAtUtc ? Date.parse(post.capturedAtUtc) : NaN;
  return Number.isFinite(t) ? `${new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : post.timestamp;
}

// Default subject line for a post (the officer can edit it).
export function defaultSubject(post: InterceptPost): string {
  return `Sir, Evidence Report for Case ${post.id.toUpperCase()} - Username ${post.channel} (${post.districtName})`;
}

// Default e-mail body for a post (the officer can edit it).
export function defaultBody(post: InterceptPost): string {
  return [
    'Sir,',
    '',
    `This is the evidence of the case on which we were working, involving username/channel ${post.channel} (${post.districtName}).`,
    '',
    `Case ID: ${post.id.toUpperCase()}`,
    `Crime Category: ${(post.categories ?? []).join(', ') || 'Unclassified'}`,
    `SHA-256 Digest: ${post.sha256}`,
    `Captured At: ${capturedAt(post)}`,
    '',
    'The generated forensic evidence PDF report is attached for your review.',
    '',
    'Regards,',
    'PRAHARI OSINT Desk',
  ].join('\n');
}

/**
 * "Direct mail evidence": the officer types only the recipient address; subject, body and the Section 63 PDF are
 * generated, and one click sends them (SMTP when configured on the server, otherwise a logged dry run).
 */
export const DispatchToAuthority: React.FC<{ post: InterceptPost; casePosts: InterceptPost[]; onClose: () => void }> = ({ post, casePosts, onClose }) => {
  const [officer, setOfficer] = useState(getOfficer());
  const [recipientEmail, setRecipientEmail] = useState('');
  const [subject, setSubject] = useState(() => defaultSubject(post));
  const [body, setBody] = useState(() => defaultBody(post));
  const [busy, setBusy] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  useEffect(() => subscribeAccessToken(() => setOfficer(getOfficer())), []);
  // a different case gets fresh text
  useEffect(() => {
    setSubject(defaultSubject(post));
    setBody(defaultBody(post));
    setOutcome(null);
  }, [post.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const email = recipientEmail.trim();
  const allowed = hasRank(officer, 'INSPECTOR');
  const emailOk = EMAIL_RE.test(email);
  const mailto = useMemo(
    () => `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`,
    [email, subject, body],
  );

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailOk || !allowed || busy) return;
    sound.playMechanicalClick();
    setOutcome(null);
    setBusy('Generating evidence PDF…');
    const context = await collectReportContext(post, casePosts);
    const pdf = buildDossierPDF(post, { ...context, download: false });
    setBusy('Sending evidence mail…');
    const out = await prahariApi.dispatchDossierEmail(post.id, {
      recipientEmail: email,
      recipientRole: 'Recipient authority',
      subject: subject.trim(),
      body,
      pdfBase64: pdf.base64,
      filename: pdf.filename,
    });
    setBusy(null);
    if (out.ok && out.result) {
      sound.playSuccessChime();
      setOutcome({ kind: 'sent', result: out.result });
    } else if (out.offline) {
      // Backend unreachable: download the PDF so the officer can attach it to the mail-app draft.
      generateDossierPDF(post, context);
      setOutcome({ kind: 'offline', filename: pdf.filename });
    } else {
      setOutcome({ kind: 'error', message: out.error || 'Dispatch failed' });
    }
  };

  const field =
    'w-full rounded-md border border-amber-500/25 bg-black/40 px-2.5 py-1.5 font-mono text-amber-50 placeholder:text-amber-200/30 focus:border-amber-400 focus:outline-none';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <form
        onSubmit={send}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Direct mail evidence"
        className="max-h-[calc(100vh-32px)] w-[min(560px,100%)] overflow-y-auto rounded-xl border-2 border-amber-500/40 bg-[#1C120C] p-5 text-amber-50 shadow-[0_25px_70px_rgba(0,0,0,0.8)]"
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-amber-300" aria-hidden />
            <h3 className="font-mono text-[12px] font-bold tracking-[0.14em]">DIRECT MAIL EVIDENCE</h3>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-amber-200/50 hover:text-amber-100" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mb-3 font-mono text-[10px] leading-relaxed text-amber-200/60">
          Enter the recipient&apos;s address. The subject, message and the Section 63 evidence PDF for{' '}
          <span className="text-amber-200">{post.id}</span> are filled in for you; edit them if needed.
        </p>

        <label className="block font-mono text-[10px] font-bold tracking-wider text-amber-200/80" htmlFor="dm-email">
          RECIPIENT AUTHORITY EMAIL
        </label>
        <input
          id="dm-email"
          type="email"
          required
          autoFocus
          value={recipientEmail}
          onChange={(e) => setRecipientEmail(e.target.value)}
          placeholder="sp.cybercell@police.rajasthan.gov.in"
          spellCheck={false}
          className={`${field} mt-1 text-[12px]`}
        />

        <label className="mt-3 block font-mono text-[10px] font-bold tracking-wider text-amber-200/80" htmlFor="dm-subject">
          SUBJECT <span className="font-normal text-amber-200/40">(auto-generated, editable)</span>
        </label>
        <input id="dm-subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} className={`${field} mt-1 text-[11px]`} />

        <label className="mt-3 block font-mono text-[10px] font-bold tracking-wider text-amber-200/80" htmlFor="dm-body">
          MESSAGE <span className="font-normal text-amber-200/40">(auto-generated, editable)</span>
        </label>
        <textarea id="dm-body" value={body} onChange={(e) => setBody(e.target.value)} rows={12} maxLength={20000} className={`${field} mt-1 resize-y text-[11px] leading-relaxed`} />
        <p className="mt-1 font-mono text-[9px] text-amber-200/40">
          The server adds who sent it and the attached PDF&apos;s SHA-256 below your message.
        </p>

        <button
          type="submit"
          disabled={!!busy || !allowed || !emailOk}
          title={!allowed ? `Needs INSPECTOR rank or above (you are ${officer?.rank ?? 'not signed in'})` : !emailOk ? 'Enter a valid e-mail address' : undefined}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-md bg-gradient-to-r from-amber-600 to-orange-600 py-2.5 font-mono text-[11px] font-bold tracking-[0.14em] text-white shadow-[0_0_15px_rgba(245,158,11,0.35)] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
          {busy ?? 'SEND EVIDENCE MAIL'}
        </button>
        {!allowed && (
          <p className="mt-1.5 font-mono text-[10px] text-amber-300/80">
            Sending needs INSPECTOR rank or above. {officer ? `You are signed in as ${officer.rank}.` : 'Sign in first.'}
          </p>
        )}

        <a
          href={emailOk ? mailto : undefined}
          aria-disabled={!emailOk}
          className={`mt-2 inline-flex items-center gap-1 font-mono text-[10px] ${emailOk ? 'text-amber-200/80 underline hover:text-white' : 'cursor-not-allowed text-amber-200/30'}`}
          title="Opens a draft in your own mail app; attach the downloaded PDF yourself"
        >
          <ExternalLink className="h-3 w-3" aria-hidden /> Open in local mail app
        </a>

        {outcome?.kind === 'sent' && (
          <div
            className={`mt-3 rounded-lg border p-2.5 font-mono text-[10px] leading-relaxed ${
              outcome.result.mode === 'smtp' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100' : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-100'
            }`}
            role="status"
          >
            <div className="mb-1 flex items-center gap-1.5 font-bold">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
              {outcome.result.mode === 'smtp' ? 'EVIDENCE MAIL SENT' : 'DRY RUN: SMTP IS NOT SET UP, SO NOTHING WAS E-MAILED'}
            </div>
            <div>To: {outcome.result.recipientEmail}</div>
            <div>At: {new Date(outcome.result.dispatchedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</div>
            <div>PDF SHA-256: {outcome.result.pdfSha256.slice(0, 16)}… ({(outcome.result.pdfBytes / 1024).toFixed(1)} KB)</div>
            <div className="mt-1 opacity-70">Recorded in the audit log as DISPATCH_EVIDENCE.</div>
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
            The server is not reachable, so nothing was sent or logged. {outcome.filename} was downloaded: use
            &quot;Open in local mail app&quot; and attach it.
          </div>
        )}
      </form>
    </div>
  );
};
