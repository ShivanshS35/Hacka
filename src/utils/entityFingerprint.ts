import { useEffect, useMemo, useState } from 'react';
import type { CrimeCategory, InterceptPost } from '../types';
import { prahariApi } from '../services/api';

/**
 * Six-axis fingerprint of one identifier (phone, UPI, handle, wallet, bank account), computed from the posts
 * already in the feed. No backend call is needed.
 *
 * Normalisation to 0-100 (each cap is a fixed, non-zero constant, so there is no division by zero):
 *   mentions:       min(mentions, 50)       / 50  * 100
 *   categories:     categories              / 4   * 100
 *   districts:      min(districts, 10)      / 10  * 100
 *   timeSpanHours:  min(spanHours, 168)     / 168 * 100   (168 h = one week)
 *   financialLinks: min(financialLinks, 20) / 20  * 100
 *   avgConfidence:  average confidence, already 0-100 (0 when there are no mentions)
 */
export const FINGERPRINT_CAPS = { mentions: 50, categories: 4, districts: 10, timeSpanHours: 168, financialLinks: 20, avgConfidence: 100 } as const;

export type FingerprintAxis = keyof typeof FINGERPRINT_CAPS;

export const FINGERPRINT_AXES: FingerprintAxis[] = ['mentions', 'categories', 'districts', 'timeSpanHours', 'financialLinks', 'avgConfidence'];

export const FINGERPRINT_LABELS: Record<FingerprintAxis, string> = {
  mentions: 'Mentions',
  categories: 'Categories',
  districts: 'Districts',
  timeSpanHours: 'Time span (h)',
  financialLinks: 'Financial links',
  avgConfidence: 'Avg confidence',
};

export interface EntityFingerprint {
  value: string;
  raw: Record<FingerprintAxis, number>;
  normalised: Record<FingerprintAxis, number>;
  /** The category with the most mentions, 'MIXED' when two or more tie, null when there are none. */
  dominantCategory: CrimeCategory | 'MIXED' | null;
  /** Every normalised axis has the same value: the regular hexagon carries no comparison signal. */
  allAxesEqual: boolean;
}

// Canonical form of an identifier so "+91 98765-43210", "9876543210" and "@Name" vs "name" compare equal.
export function entityKey(value: string): string {
  const v = value.trim().toLowerCase().replace(/^@/, '');
  const digits = v.replace(/\D/g, '');
  // phone-like (only digits, spaces, +, -, brackets): compare the last 10 digits
  if (digits.length >= 10 && /^[\d\s+\-()]+$/.test(v)) return digits.slice(-10);
  return v;
}

// Every identifier a post references, as canonical keys (the post's own channel counts as a handle).
function postKeys(post: InterceptPost): Set<string> {
  const e = post.entities;
  const keys = new Set<string>();
  const add = (list?: string[]) => list?.forEach((x) => x && keys.add(entityKey(x)));
  if (e) {
    add(e.phones);
    add(e.upis);
    add(e.handles);
    add(e.wallets);
    add(e.bankAccounts);
  }
  if (post.channel) keys.add(entityKey(post.channel));
  return keys;
}

// Financial identifiers (wallets, UPIs, bank accounts) of a post, as canonical keys.
function financialKeys(post: InterceptPost): string[] {
  const e = post.entities;
  return e ? [...(e.wallets ?? []), ...(e.upis ?? []), ...(e.bankAccounts ?? [])].map(entityKey) : [];
}

// Best timestamp of a post in ms: when it was published, else when PRAHARI stored it; null if neither parses.
function postTime(post: InterceptPost): number | null {
  for (const s of [post.sourceTimestamp, post.capturedAtUtc]) {
    const t = s ? Date.parse(s) : NaN;
    if (Number.isFinite(t)) return t;
  }
  return null;
}

// Index of identifier key -> posts that reference it, built once per feed array (O(total identifiers)).
const indexCache = new WeakMap<InterceptPost[], Map<string, InterceptPost[]>>();
function indexFor(posts: InterceptPost[]): Map<string, InterceptPost[]> {
  let index = indexCache.get(posts);
  if (!index) {
    index = new Map();
    for (const p of posts) {
      for (const k of postKeys(p)) {
        const list = index.get(k);
        if (list) list.push(p);
        else index.set(k, [p]);
      }
    }
    indexCache.set(posts, index);
  }
  return index;
}

// Finished fingerprints per feed array and identifier; a new feed array (a new "feed version") starts afresh.
const fingerprintCache = new WeakMap<InterceptPost[], Map<string, EntityFingerprint>>();

// Computes (or returns the cached) six-axis fingerprint of `entityValue` over `intercepts`.
export function computeFingerprint(entityValue: string, intercepts: InterceptPost[]): EntityFingerprint {
  const key = entityKey(entityValue);
  let perFeed = fingerprintCache.get(intercepts);
  if (!perFeed) {
    perFeed = new Map();
    fingerprintCache.set(intercepts, perFeed);
  }
  const cached = perFeed.get(key);
  if (cached) return cached;

  const posts = indexFor(intercepts).get(key) ?? [];
  const categoryCounts = new Map<CrimeCategory, number>();
  const districts = new Set<string>();
  const finLinks = new Set<string>();
  let minT = Infinity;
  let maxT = -Infinity;
  let confSum = 0;

  for (const p of posts) {
    p.categories?.forEach((c) => categoryCounts.set(c, (categoryCounts.get(c) ?? 0) + 1));
    if (p.districtId && p.districtId !== 'unknown') districts.add(p.districtId);
    financialKeys(p).forEach((f) => f !== key && finLinks.add(f));
    const t = postTime(p);
    if (t !== null) {
      minT = Math.min(minT, t);
      maxT = Math.max(maxT, t);
    }
    // confidence is stored 0-1; accept 0-100 too
    const c = Number(p.confidence) || 0;
    confSum += c <= 1 ? c * 100 : c;
  }

  const raw: Record<FingerprintAxis, number> = {
    mentions: posts.length,
    categories: categoryCounts.size,
    districts: districts.size,
    timeSpanHours: maxT > minT ? Math.round(((maxT - minT) / 3_600_000) * 10) / 10 : 0,
    financialLinks: finLinks.size,
    avgConfidence: posts.length ? Math.round(confSum / posts.length) : 0,
  };
  const normalised = Object.fromEntries(
    FINGERPRINT_AXES.map((a) => [a, Math.round((Math.min(Math.max(raw[a], 0), FINGERPRINT_CAPS[a]) / FINGERPRINT_CAPS[a]) * 100)]),
  ) as Record<FingerprintAxis, number>;

  let dominantCategory: EntityFingerprint['dominantCategory'] = null;
  const ranked = [...categoryCounts.entries()].sort((a, b) => b[1] - a[1]);
  if (ranked.length === 1 || (ranked.length > 1 && ranked[0][1] > ranked[1][1])) dominantCategory = ranked[0][0];
  else if (ranked.length > 1) dominantCategory = 'MIXED';

  const n = FINGERPRINT_AXES.map((a) => normalised[a]);
  const fp: EntityFingerprint = { value: entityValue, raw, normalised, dominantCategory, allAxesEqual: n.every((x) => x === n[0]) };
  perFeed.set(key, fp);
  return fp;
}

// Server fingerprints (all stored posts), cached for 30 s per identifier.
const serverCache = new Map<string, { at: number; fp: EntityFingerprint }>();

// Fingerprint for display: the browser's posts at once, replaced by the server's (all stored posts) when it answers.
export function useFingerprint(entityValue: string | null | undefined, intercepts: InterceptPost[]): EntityFingerprint | null {
  const local = useMemo(() => (entityValue ? computeFingerprint(entityValue, intercepts) : null), [entityValue, intercepts]);
  const [server, setServer] = useState<EntityFingerprint | null>(null);
  useEffect(() => {
    setServer(null);
    if (!entityValue) return;
    const key = entityKey(entityValue);
    const hit = serverCache.get(key);
    if (hit && Date.now() - hit.at < 30_000) {
      setServer(hit.fp);
      return;
    }
    let live = true;
    prahariApi.getEntityFingerprint(entityValue).then((fp) => {
      if (!fp) return;
      serverCache.set(key, { at: Date.now(), fp });
      if (live) setServer(fp);
    });
    return () => {
      live = false;
    };
  }, [entityValue]);
  // the server searched every stored post, so it wins whenever it found at least as much
  return server && server.raw.mentions >= (local?.raw.mentions ?? 0) ? server : local;
}

