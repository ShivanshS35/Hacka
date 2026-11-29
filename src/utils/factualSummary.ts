import type { InterceptPost } from '../types';
import { prahariApi, type FactualSummary } from '../services/api';
import { entityKey } from './entityFingerprint';

/**
 * Browser copy of backend/factual_summary.py, used when the backend is offline. Deterministic: every sentence
 * comes from stored fields and ends with the ids of the messages it rests on, e.g. "[post_ab12cd]".
 */
const LABEL =
  'Deterministic summary built from the stored records; every claim is cited to a message listed in the referenced records.';
const MAX_RELATED_IDENTIFIERS = 2;
const MAX_CITES_PER_SENTENCE = 3;
const KINDS: [keyof InterceptPost['entities'], string][] = [
  ['upis', 'UPI ID'],
  ['phones', 'phone'],
  ['wallets', 'wallet'],
  ['bankAccounts', 'bank account'],
  ['handles', 'handle'],
];

// Identifiers of a post as [label, original value, key], minus generic/shared ones flagged by the extractor.
function identifiers(post: InterceptPost): [string, string, string][] {
  const shared = new Set((post.sharedIdentifiers ?? []).map((s) => entityKey(String((s as { value?: string }).value ?? ''))));
  const out: [string, string, string][] = [];
  const seen = new Set<string>();
  for (const [field, label] of KINDS) {
    for (const v of (post.entities?.[field] as string[] | undefined) ?? []) {
      const k = entityKey(String(v));
      if (k && !shared.has(k) && !seen.has(k)) {
        seen.add(k);
        out.push([label, String(v), k]);
      }
    }
  }
  return out;
}

// "YYYY-MM-DD HH:MM UTC" from the source time, else the capture time; "an unknown time" if neither parses.
function when(post: InterceptPost): string {
  for (const raw of [post.sourceTimestamp, post.capturedAtUtc]) {
    const t = raw ? Date.parse(raw) : NaN;
    if (Number.isFinite(t)) return new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
  return 'an unknown time';
}

// Lower-case hex SHA-256 of a UTF-8 string (Web Crypto).
async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Builds the cited summary of `post` from the posts loaded in the browser.
export async function buildFactualSummaryLocally(post: InterceptPost, pool: InterceptPost[]): Promise<FactualSummary> {
  const pid = post.id;
  const sentences: { text: string; citations: string[] }[] = [];
  const add = (text: string, cites: string[]) => sentences.push({ text: `${text} ${cites.map((c) => `[${c}]`).join(' ')}`, citations: cites });

  const cats = (post.categories ?? []).join(', ') || 'no crime category';
  const pct = Math.round((Number(post.confidence) || 0) * 100);
  add(`Message ${pid} was published in ${post.channel || 'an unknown channel'} at ${when(post)} and the rules classify it as ${cats} with a rule-match score of ${pct}%.`, [pid]);

  const ids = identifiers(post);
  if (ids.length) {
    const listed = ids.slice(0, 4).map(([label, value]) => `${label} ${value}`).join(', ');
    const more = ids.length > 4 ? ` and ${ids.length - 4} more` : '';
    add(`It contains ${ids.length} identifier${ids.length !== 1 ? 's' : ''}: ${listed}${more}.`, [pid]);
  } else {
    add('No phone number, UPI ID, wallet, bank account or handle was extracted from it.', [pid]);
  }
  if (post.matchedSlang?.length) add(`The matched terms are: ${post.matchedSlang.slice(0, 6).join(', ')}.`, [pid]);
  if (post.districtName && (post.districtId || 'unknown') !== 'unknown') add(`The text places it in ${post.districtName} district.`, [pid]);

  const referenced = [pid];
  let linked = 0;
  for (const [label, value, key] of ids) {
    if (linked >= MAX_RELATED_IDENTIFIERS) break;
    const others = pool
      .filter((p) => p.id !== pid && identifiers(p).some(([, , k]) => k === key))
      .sort((a, b) => (when(a) + a.id).localeCompare(when(b) + b.id));
    if (!others.length) continue;
    const cites = others.slice(0, MAX_CITES_PER_SENTENCE).map((p) => p.id);
    const channels = Array.from(new Set(others.map((p) => p.channel || '?'))).sort();
    const chanText = channels.slice(0, 3).join(', ') + (channels.length > 3 ? ` and ${channels.length - 3} more` : '');
    add(`The ${label} ${value} also appears in ${others.length} other stored message${others.length !== 1 ? 's' : ''} from ${chanText}.`, cites);
    cites.forEach((c) => !referenced.includes(c) && referenced.push(c));
    linked += 1;
  }
  if (ids.length && !linked) add('No other stored message shares these identifiers.', [pid]);
  if (sentences.length < 4) add(`The SHA-256 digest of its raw text begins ${(post.sha256 || '').slice(0, 16)}.`, [pid]);
  const kept = sentences.slice(0, 6);

  const byId = new Map(pool.map((p) => [p.id, p]));
  byId.set(pid, post);
  const records = referenced
    .filter((r) => byId.has(r))
    .map((r) => {
      const p = byId.get(r)!;
      return { id: r, channel: p.channel, timestamp: when(p), sha256: p.sha256, text: p.rawText || '' };
    });
  const summaryText = kept.map((s) => s.text).join('\n');
  return { postId: pid, mode: 'deterministic-local', label: LABEL, sentences: kept, summaryText, summarySha256: await sha256Hex(summaryText), records };
}

// Summary from the backend (all stored posts), falling back to the posts loaded in the browser when it is offline.
export async function getFactualSummary(post: InterceptPost, pool: InterceptPost[]): Promise<FactualSummary> {
  return (await prahariApi.getDossierSummary(post.id)) ?? buildFactualSummaryLocally(post, pool);
}
