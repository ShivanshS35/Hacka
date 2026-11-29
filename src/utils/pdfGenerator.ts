import jsPDF from 'jspdf';
import { InterceptPost } from '../types';
import type { OfficerProfile } from '../services/accessToken';
import type { FactualSummary } from '../services/api';

/**
 * Sanitizes text for jsPDF standard fonts.
 * Replaces non-ASCII symbols (such as Indian Rupee ₹, smart quotes, em-dashes)
 * that cause jsPDF text-metrics measurement bugs and horizontal overflow.
 */
function sanitizePdfText(str: string): string {
  if (!str) return '';
  return str
    .replace(/₹/g, 'Rs. ')
    .replace(/₹/g, 'Rs. ')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/[•·]/g, '-')
    .replace(/[^\x20-\x7E\n]/g, ' ') // replace any remaining non-standard chars
    .replace(/\s+/g, ' ')
    .trim();
}

/** Server-side check results shown in Part B (from POST /api/dossier/{id}/verify). */
export interface DossierVerification {
  match: boolean;
  checkedAtUtc?: string;
  recomputed?: string;
  evidenceChain?: { chained: boolean; recordHashValid?: boolean; chainLinkValid?: boolean; signatureValid?: boolean; reason?: string | null };
}

export interface DossierPdfOptions {
  /** Logged-in officer; pre-fills Part A. Blank signature lines are printed when absent. */
  officer?: OfficerProfile | null;
  /** Result of a fresh server verification, if one was run. */
  verification?: DossierVerification | null;
  /** Risk from the alert builder, if known. */
  risk?: { level: string; score?: number } | null;
  /** Station public key from GET /api/pubkey, if fetched. */
  publicKey?: { keyId: string; publicKey: string } | null;
  /** Cited factual summary (section 0) and the records it cites (final section). */
  summary?: FactualSummary | null;
  /** Trigger a browser download (default true). */
  download?: boolean;
}

export interface DossierPdfResult {
  filename: string;
  blob: Blob;
  /** Plain base64 of the PDF bytes (no data: prefix), ready for e-mail dispatch. */
  base64: string;
}

const PAGE_W = 210;
const PAGE_H = 297;
const M = 16; // margin
const CW = PAGE_W - M * 2;
const FOOTER_RESERVE = 22;

const INK: [number, number, number] = [20, 24, 32];
const MUTED: [number, number, number] = [95, 105, 120];
const RULE: [number, number, number] = [200, 206, 214];
const NAVY: [number, number, number] = [10, 30, 60];
const ACCENT: [number, number, number] = [0, 140, 170];

const DISCLAIMER =
  'Generated as a technical draft to support certification under Section 63, BSA 2023. Final legal admissibility requires physical/digital signature by the authorized officer.';

function istString(iso?: string): string {
  if (!iso) return 'not recorded';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return sanitizePdfText(iso);
  return `${d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })} IST`;
}

function utcString(iso?: string): string {
  if (!iso) return 'not recorded';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? sanitizePdfText(iso) : d.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
}

function deviceDescription(): string {
  if (typeof navigator === 'undefined') return 'not recorded';
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chromium-based browser' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : /iPhone|iPad/.test(ua) ? 'iOS' : 'unknown OS';
  return `${browser} on ${os}; PRAHARI web console (${typeof location !== 'undefined' ? location.host : 'local'})`;
}

/** Writes the report; returns the jsPDF document. Layout grows onto extra pages as needed. */
function renderReport(post: InterceptPost, opts: DossierPdfOptions): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const generatedAt = new Date().toISOString();
  const caseId = `PRH-${post.id.replace(/^post_/, '').toUpperCase()}`;
  let y = M;

  const setInk = (c: [number, number, number]) => doc.setTextColor(c[0], c[1], c[2]);

  const pageChrome = () => {
    // top band
    doc.setFillColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.rect(0, 0, PAGE_W, 9, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(255, 255, 255);
    doc.text('PRAHARI // RAJASTHAN POLICE CYBER CELL', M, 6);
    doc.setFont('helvetica', 'normal');
    doc.text(`DRAFT - Section 63 BSA 2023 - ${caseId}`, PAGE_W - M, 6, { align: 'right' });
  };

  const newPage = () => {
    doc.addPage();
    pageChrome();
    y = 16;
  };

  const ensure = (h: number) => {
    if (y + h > PAGE_H - FOOTER_RESERVE) newPage();
  };

  const heading = (num: string, title: string, sub?: string) => {
    ensure(16);
    y += 3;
    doc.setFillColor(238, 243, 248);
    doc.rect(M, y - 4.2, CW, sub ? 10.5 : 6.5, 'F');
    doc.setDrawColor(ACCENT[0], ACCENT[1], ACCENT[2]);
    doc.setLineWidth(0.8);
    doc.line(M, y - 4.2, M, y + (sub ? 6.3 : 2.3));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    setInk(NAVY);
    doc.text(`${num}. ${title}`, M + 3, y);
    if (sub) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7.5);
      setInk(MUTED);
      doc.text(sub, M + 3, y + 4.3);
      y += 4.3;
    }
    y += 6;
  };

  /** Two-column label/value rows; values wrap. */
  const kv = (rows: [string, string][], labelW = 46) => {
    doc.setFontSize(8.5);
    for (const [label, value] of rows) {
      const lines = doc.splitTextToSize(sanitizePdfText(value) || '-', CW - labelW - 2) as string[];
      const h = Math.max(1, lines.length) * 4.1 + 1.2;
      ensure(h);
      doc.setFont('helvetica', 'bold');
      setInk(MUTED);
      doc.text(label, M + 2, y);
      doc.setFont('helvetica', 'normal');
      setInk(INK);
      doc.text(lines, M + labelW, y);
      y += h;
    }
  };

  const paragraph = (text: string, size = 8.5, style: 'normal' | 'italic' | 'bold' = 'normal', color = INK, mono = false) => {
    doc.setFont(mono ? 'courier' : 'helvetica', style);
    doc.setFontSize(size);
    setInk(color);
    const lines = doc.splitTextToSize(sanitizePdfText(text), CW - 4) as string[];
    const lh = size * 0.45;
    for (const line of lines) {
      ensure(lh + 0.5);
      doc.text(line, M + 2, y);
      y += lh;
    }
    y += 1.5;
  };

  /** A hash or signature in a grey box, broken across lines without splitting on spaces. */
  const codeBox = (label: string, value: string) => {
    const chunks = (value || '-').match(/.{1,64}/g) || ['-'];
    const h = 5 + chunks.length * 3.8;
    ensure(h + 2);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    setInk(MUTED);
    doc.text(label, M + 2, y);
    y += 1.5;
    doc.setFillColor(245, 247, 250);
    doc.setDrawColor(RULE[0], RULE[1], RULE[2]);
    doc.setLineWidth(0.2);
    doc.rect(M + 2, y, CW - 4, chunks.length * 3.8 + 2, 'FD');
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.8);
    setInk(INK);
    chunks.forEach((c, i) => doc.text(c, M + 4, y + 3.6 + i * 3.8));
    y += chunks.length * 3.8 + 5;
  };

  const signatureBlock = (title: string, fields: [string, string][]) => {
    ensure(46);
    doc.setDrawColor(RULE[0], RULE[1], RULE[2]);
    doc.setLineWidth(0.3);
    doc.rect(M + 2, y, CW - 4, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    setInk(NAVY);
    doc.text(title, M + 5, y + 5.5);
    let fy = y + 12;
    doc.setFontSize(8);
    for (const [label, value] of fields) {
      doc.setFont('helvetica', 'normal');
      setInk(MUTED);
      doc.text(`${label}:`, M + 5, fy);
      if (value) {
        setInk(INK);
        doc.setFont('helvetica', 'bold');
        doc.text(sanitizePdfText(value), M + 40, fy);
      } else {
        doc.setDrawColor(150, 150, 150);
        doc.line(M + 40, fy + 0.8, M + 110, fy + 0.8);
      }
      fy += 6;
    }
    doc.setDrawColor(120, 120, 120);
    doc.line(PAGE_W - M - 62, y + 33, PAGE_W - M - 6, y + 33);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    setInk(MUTED);
    doc.text('Signature (physical or digital) & official seal', PAGE_W - M - 62, y + 37);
    y += 46;
  };

  // ------------------------------------------------------------------ title
  pageChrome();
  y = 20;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  setInk(NAVY);
  doc.text('DRAFT ELECTRONIC EVIDENCE CERTIFICATE & FORENSIC REPORT', M, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  setInk(MUTED);
  doc.text('Prepared in the format of the Schedule to Section 63, Bharatiya Sakshya Adhiniyam, 2023', M, y);
  y += 4.4;
  doc.text('(erstwhile Section 65B, Indian Evidence Act, 1872)', M, y);
  y += 3;
  doc.setDrawColor(ACCENT[0], ACCENT[1], ACCENT[2]);
  doc.setLineWidth(0.5);
  doc.line(M, y, PAGE_W - M, y);
  y += 4;
  if (post.sourceType && /SYNTHETIC|DEMO/i.test(post.sourceType)) {
    paragraph('NOTE: This record is SYNTHETIC DEMONSTRATION DATA and must not be used as evidence.', 8.5, 'bold', [180, 30, 40]);
  }

  // ------------------------------------------------------------------ 0. factual summary (cited)
  const summary = opts.summary;
  if (summary && summary.sentences.length) {
    heading('0', 'FACTUAL SUMMARY', 'Every sentence ends with the message(s) it rests on; those messages are reproduced in the final section.');
    summary.sentences.forEach((s, i) => paragraph(`${i + 1}. ${s.text}`, 8.4));
    paragraph(summary.label, 7.4, 'italic', MUTED);
    codeBox('SUMMARY SHA-256 (UTF-8 text of the sentences above, one per line)', summary.summarySha256);
  }

  // ------------------------------------------------------------------ 1. header & case metadata
  const captured = post.capturedAtUtc || post.timestamp;
  const riskLine = opts.risk
    ? `${opts.risk.level}${opts.risk.score !== undefined ? ` (score ${opts.risk.score})` : ''}`
    : `Not scored in this view; classifier confidence ${Math.round((post.confidence || 0) * 100)}%`;
  heading('1', 'CASE METADATA');
  kv([
    ['Case / record ID', `${caseId}  (post ${post.id})`],
    ['Capture time (UTC)', utcString(captured)],
    ['Capture time (IST)', istString(captured)],
    ['Source platform', post.platform || 'UNKNOWN'],
    ['Channel / account', post.channel],
    ['Source type', post.sourceType || 'unknown'],
    ['Source timestamp', post.sourceTimestamp ? utcString(post.sourceTimestamp) : 'not provided by source'],
    ['Direction', (post.direction || 'UNKNOWN').replace('_', ' ')],
    ['Categories', (post.categories || []).join(', ') || 'unclassified'],
    ['Risk', riskLine],
    ['Assigned district', `${post.districtName || post.districtId} (Rajasthan)`],
    ['Report generated', `${utcString(generatedAt)} / ${istString(generatedAt)}`],
  ]);

  // ------------------------------------------------------------------ 2. Part A
  const o = opts.officer && !opts.officer.isServiceAccount ? opts.officer : null;
  heading('2', 'SCHEDULE PART A - DECLARATION BY OFFICER-IN-CHARGE', 'Draft for signature. To be completed and signed by the officer who produced the electronic record.');
  kv([
    ['Name', o ? o.fullName : '______________________________'],
    ['Rank', o ? o.rank : '______________________________'],
    ['Badge / belt number', o ? o.badgeNumber : '______________________________'],
    ['Police station / unit', o ? `${o.policeStation}, ${o.district}` : '______________________________'],
    ['Device / terminal', deviceDescription()],
  ]);
  paragraph(
    `I, the officer named above, state that the electronic record described in this report (record ${post.id}, captured ${utcString(captured)}) ` +
      'was produced by the computer/device identified above, which was in regular and lawful use by me for cyber-crime OSINT monitoring during that period. ' +
      'The content was obtained from a publicly accessible online source or from material lawfully provided to the police; no password, access control or technical protection was bypassed and no unlawful access was made. ' +
      'To the best of my knowledge the device was operating properly during the capture, and the record reproduced in Section 3 is an accurate copy of the content as captured. ' +
      'The SHA-256 hash value stated in Part B identifies this record.',
    8.3,
  );
  signatureBlock('Officer-in-Charge (Part A)', [
    ['Name & rank', o ? `${o.rank} ${o.fullName}` : ''],
    ['Badge number', o ? o.badgeNumber : ''],
    ['Date & place', ''],
  ]);

  // ------------------------------------------------------------------ 3. exhibit & identifiers
  heading('3', 'EXHIBIT - CAPTURED CONTENT & EXTRACTED IDENTIFIERS');
  paragraph('Verbatim raw text (characters outside the PDF font are shown as spaces; the hash in Part B is over the original UTF-8 text):', 7.5, 'italic', MUTED);
  paragraph(post.rawText || '', 8.5, 'normal', INK, true);
  kv([['Matched keywords / slang', (post.matchedSlang || []).join(', ') || 'none']], 46);

  const ents = post.entities || { phones: [], upis: [], handles: [], wallets: [], bankAccounts: [] };
  const idRows: [string, string][] = [];
  ents.phones.forEach((v) => idRows.push(['Phone', v]));
  ents.upis.forEach((v) => idRows.push(['UPI ID', v]));
  ents.bankAccounts.forEach((v) => idRows.push(['Bank account', v]));
  (ents.ifscCodes || []).forEach((v) => idRows.push(['IFSC', v]));
  ents.wallets.forEach((v) => idRows.push(['Crypto wallet', v]));
  ents.handles.forEach((v) => idRows.push(['Telegram / social handle', v]));

  ensure(12);
  doc.setFillColor(NAVY[0], NAVY[1], NAVY[2]);
  doc.rect(M + 2, y - 3.6, CW - 4, 5.4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(255, 255, 255);
  doc.text('#', M + 4, y);
  doc.text('TYPE', M + 12, y);
  doc.text('IDENTIFIER (as extracted)', M + 62, y);
  y += 5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.3);
  if (idRows.length === 0) {
    setInk(MUTED);
    doc.text('No identifiers extracted.', M + 12, y);
    y += 5;
  }
  idRows.forEach(([type, value], i) => {
    ensure(5.5);
    if (i % 2 === 0) {
      doc.setFillColor(245, 247, 250);
      doc.rect(M + 2, y - 3.6, CW - 4, 5.2, 'F');
    }
    setInk(INK);
    doc.text(String(i + 1), M + 4, y);
    doc.text(type, M + 12, y);
    doc.setFont('courier', 'normal');
    doc.text(sanitizePdfText(value), M + 62, y);
    doc.setFont('helvetica', 'normal');
    y += 5.2;
  });
  y += 2;

  // ------------------------------------------------------------------ 4. Part B
  const chain = post.evidenceChain;
  const v = opts.verification;
  heading('4', 'SCHEDULE PART B - CRYPTOGRAPHIC INTEGRITY & TECHNICAL VERIFICATION', 'To be completed and signed by the person in charge of the computer/device and the technical / forensic expert.');
  kv([
    ['Hash algorithm', 'SHA-256 (FIPS 180-4)'],
    ['Hash scope', post.sha256Scope || 'UTF-8 bytes of rawText'],
  ]);
  codeBox('CONTENT SHA-256 DIGEST', post.sha256);
  if (chain) {
    kv([
      ['Evidence chain entry', `#${chain.sequence}  (created ${utcString(chain.createdAt)})`],
      ['Link scheme', chain.linkScheme || 'sha256(sequence|prevHash|recordSha256|createdAt)'],
      ['Signing key ID', chain.stationSignature.keyId],
      ['Signature algorithm', `${chain.stationSignature.algorithm} over ${chain.stationSignature.canonicalization}`],
    ]);
    codeBox('STORED RECORD SHA-256 (recordSha256)', chain.recordSha256);
    codeBox('PREVIOUS LINK HASH (prevHash)', chain.prevHash);
    codeBox('THIS LINK HASH (chainHash)', chain.chainHash);
    codeBox('ED25519 STATION SIGNATURE (base64)', chain.stationSignature.signature);
    if (opts.publicKey) codeBox(`STATION PUBLIC KEY ${opts.publicKey.keyId} (base64)`, opts.publicKey.publicKey);
    paragraph(
      'Verification: obtain the station public key from GET /api/pubkey (record it independently), rebuild the canonical JSON of the signed fields ' +
        `(${chain.stationSignature.signedFields.join(', ')}) and verify the Ed25519 signature. GET /api/chain/verify re-checks the whole chain. ` +
        (chain.rfc3161Timestamp?.note || 'Trusted timestamping (RFC 3161) is not implemented; the capture time is the server clock.'),
      7.6, 'normal', MUTED,
    );
  } else {
    paragraph('This record has no evidence-chain entry (captured before the chain existed, or a local sample record). Only the content digest applies.', 8, 'italic', MUTED);
  }

  let status: string;
  if (!v) status = 'NOT CHECKED at report time (backend not reachable or check not requested)';
  else {
    const c = v.evidenceChain;
    const chainPart = !c ? '' : !c.chained ? '; NOT CHAINED' : c.recordHashValid && c.chainLinkValid && c.signatureValid ? '; chain link & Ed25519 signature VERIFIED' : `; CHAIN CHECK FAILED${c.reason ? ` (${c.reason})` : ''}`;
    status = `${v.match ? 'MATCH - stored text still hashes to the recorded digest' : 'MISMATCH - stored text no longer matches'}${chainPart}${v.checkedAtUtc ? ` (checked ${utcString(v.checkedAtUtc)})` : ''}`;
  }
  kv([['Server verification', status]]);

  signatureBlock('Person in charge of the computer / device (Part B)', [
    ['Name & designation', ''],
    ['Device / system', 'PRAHARI OSINT server (SQLite evidence store)'],
    ['Date & place', ''],
  ]);
  signatureBlock('Technical / forensic expert (Part B)', [
    ['Name & designation', ''],
    ['Organisation', ''],
    ['Date & place', ''],
  ]);

  // ------------------------------------------------------------------ 5. legal footer
  heading('5', 'LEGAL NOTE');
  paragraph(DISCLAIMER, 8.5, 'bold', NAVY);
  paragraph(
    'This document is produced by a hackathon prototype. The SHA-256 digest and Ed25519 signature show that the record has not changed since capture and that it was produced by this server; they do not identify the officer or prove the time of capture. Have the police legal cell review before any use in proceedings.',
    7.6, 'normal', MUTED,
  );

  // ------------------------------------------------------------------ 6. referenced records (own page)
  if (summary && summary.records.length) {
    newPage();
    heading('6', 'REFERENCED EVIDENCE RECORDS & SUMMARY INTEGRITY', 'The messages cited in Section 0, as stored. Hashes are SHA-256 over each message\'s original UTF-8 text.');
    codeBox('SUMMARY SHA-256', summary.summarySha256);
    paragraph(
      summary.mode === 'deterministic'
        ? 'Summary built by the PRAHARI server from all stored records.'
        : 'Summary built in the browser from the records loaded at the time (server unreachable).',
      7.4, 'italic', MUTED,
    );
    for (const r of summary.records) {
      ensure(30);
      kv([
        ['Message', `[${r.id}]`],
        ['Channel', r.channel || '-'],
        ['Time', r.timestamp],
      ], 30);
      codeBox('SHA-256', r.sha256 || '-');
      paragraph(r.text || '', 8, 'normal', INK, true);
      y += 2;
    }
  }

  // page numbers + footer disclaimer on every page
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor(RULE[0], RULE[1], RULE[2]);
    doc.setLineWidth(0.2);
    doc.line(M, PAGE_H - 15, PAGE_W - M, PAGE_H - 15);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(6.6);
    setInk(MUTED);
    doc.text(doc.splitTextToSize(DISCLAIMER, CW - 22) as string[], M, PAGE_H - 11.5);
    doc.setFont('helvetica', 'normal');
    doc.text(`Page ${i} of ${pages}`, PAGE_W - M, PAGE_H - 11.5, { align: 'right' });
  }
  return doc;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

/** Builds the Section 63 draft report in memory (no download): Blob + base64 for e-mail dispatch. */
export function buildDossierPDF(post: InterceptPost, options: DossierPdfOptions = {}): DossierPdfResult {
  const doc = renderReport(post, options);
  const buf = doc.output('arraybuffer');
  const filename = `PRAHARI_Section63_Draft_${post.id}.pdf`;
  return { filename, blob: new Blob([buf], { type: 'application/pdf' }), base64: arrayBufferToBase64(buf) };
}

/**
 * Generates the Section 63 BSA 2023 draft evidence report. Downloads it by default and also returns
 * the Blob and base64 so the same file can be attached to an authority dispatch.
 */
export function generateDossierPDF(post: InterceptPost, options: DossierPdfOptions = {}): DossierPdfResult {
  const result = buildDossierPDF(post, options);
  if (options.download !== false) {
    const url = URL.createObjectURL(result.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = result.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  return result;
}
