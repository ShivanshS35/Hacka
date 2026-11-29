import type { InterceptPost } from '../types';
import { entityKey } from './entityFingerprint';

/** A district hint for a post that names no place, taken from linked posts. Never placed on the map. */
export interface DistrictSuggestion {
  districtId: string;
  districtName: string;
  /** What links them: a shared identifier kind ("UPI", "phone", …) or "channel". */
  via: string;
  /** How many linked posts name that district. */
  posts: number;
}

const KINDS: [keyof InterceptPost['entities'], string][] = [
  ['upis', 'UPI'],
  ['phones', 'phone'],
  ['wallets', 'wallet'],
  ['bankAccounts', 'bank account'],
  ['handles', 'handle'],
];

// True when the post names none of the known districts.
export function hasNoDistrict(post: InterceptPost): boolean {
  return !post.districtId || post.districtId === 'unknown';
}

// Identifier keys of a post with their kind label, minus generic/shared ones the extractor flagged.
function identifierKeys(post: InterceptPost): [string, string][] {
  const shared = new Set((post.sharedIdentifiers ?? []).map((s) => entityKey(String((s as { value?: string }).value ?? ''))));
  const out: [string, string][] = [];
  for (const [field, label] of KINDS) {
    for (const v of (post.entities?.[field] as string[] | undefined) ?? []) {
      const k = entityKey(String(v));
      if (k && !shared.has(k)) out.push([k, label]);
    }
  }
  return out;
}

interface Index {
  byIdentifier: Map<string, InterceptPost[]>;
  byChannel: Map<string, InterceptPost[]>;
}
const indexCache = new WeakMap<InterceptPost[], Index>();

// Located posts indexed by identifier and by channel, built once per feed array.
function indexFor(posts: InterceptPost[]): Index {
  let idx = indexCache.get(posts);
  if (idx) return idx;
  idx = { byIdentifier: new Map(), byChannel: new Map() };
  for (const p of posts) {
    if (hasNoDistrict(p)) continue;
    for (const [k] of identifierKeys(p)) (idx.byIdentifier.get(k) ?? idx.byIdentifier.set(k, []).get(k)!).push(p);
    const ch = (p.channel || '').toLowerCase();
    if (ch) (idx.byChannel.get(ch) ?? idx.byChannel.set(ch, []).get(ch)!).push(p);
  }
  indexCache.set(posts, idx);
  return idx;
}

// Most common district among linked posts; ties are left unresolved (no suggestion) to avoid guessing.
function topDistrict(linked: InterceptPost[]): { id: string; name: string; count: number } | null {
  const counts = new Map<string, { name: string; count: number }>();
  for (const p of linked) {
    const c = counts.get(p.districtId) ?? { name: p.districtName, count: 0 };
    c.count += 1;
    counts.set(p.districtId, c);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1].count - a[1].count);
  if (!ranked.length || (ranked[1] && ranked[1][1].count === ranked[0][1].count)) return null;
  return { id: ranked[0][0], name: ranked[0][1].name, count: ranked[0][1].count };
}

// Suggests a district for a post with no place name: shared identifiers first, then the same channel.
export function suggestDistrict(post: InterceptPost, posts: InterceptPost[]): DistrictSuggestion | null {
  if (!hasNoDistrict(post)) return null;
  const idx = indexFor(posts);
  for (const [k, label] of identifierKeys(post)) {
    const linked = (idx.byIdentifier.get(k) ?? []).filter((p) => p.id !== post.id);
    const top = topDistrict(linked);
    if (top) return { districtId: top.id, districtName: top.name, via: `shared ${label}`, posts: top.count };
  }
  const linked = (idx.byChannel.get((post.channel || '').toLowerCase()) ?? []).filter((p) => p.id !== post.id);
  const top = topDistrict(linked);
  return top ? { districtId: top.id, districtName: top.name, via: 'same channel', posts: top.count } : null;
}
