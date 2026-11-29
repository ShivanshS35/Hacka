import { geminiHeaders } from './geminiKey';
import { authHeaders, getAccessToken, getOfficer, markTokenRejected, setSession, type OfficerProfile } from './accessToken';
import {
  ComplaintSummary,
  InterceptPost, DistrictIntel, CrimeCategory, EntityNode, EntityEdge, ThreatAlert, CoordinatedGroup,
  AnalystStatus, VerifyResult, AuditEntry, AuditChainStatus, Platform,
} from '../types';

const RAW_API_URL = (import.meta.env.VITE_API_URL as string) || 'http://localhost:8000';
const API_BASE_URL = `${RAW_API_URL.replace(/\/+$/, '')}/api`;
const WS_URL =
  (import.meta.env.VITE_WS_URL as string) ||
  `${RAW_API_URL.replace(/\/+$/, '').replace(/^http/, 'ws')}/ws/stream`;

export interface ScanTextPayload {
  text: string;
  channel?: string;
  districtId?: string;
  platform?: Platform;
  analyst?: string;
}

export interface DispatchPayload {
  recipientEmail: string;
  recipientRole: string;
  remarks?: string;
  pdfBase64: string;
  filename: string;
  /** Officer-edited subject and body; the server writes its own when these are omitted. */
  subject?: string;
  body?: string;
}

export interface FactualSummary {
  postId: string;
  mode: 'deterministic' | 'deterministic-local';
  label: string;
  sentences: { text: string; citations: string[] }[];
  summaryText: string;
  summarySha256: string;
  records: { id: string; channel: string; timestamp: string; sha256: string; text: string }[];
}

export interface DispatchResult {
  status: 'SENT' | 'SIMULATED_DISPATCH';
  mode: 'smtp' | 'dry_run';
  recipientEmail: string;
  recipientRole: string;
  pdfSha256: string;
  pdfBytes: number;
  dispatchedAt: string;
  caseId: string;
  message: string;
}

export type WatchStatus = 'ACTIVE' | 'CANDIDATE' | 'PAUSED' | 'REMOVED' | 'UNREACHABLE';

export interface WatchChannel {
  /** "@username", or the display name for channels without one. */
  handle: string;
  /** Stable id used in API paths. */
  key: string;
  displayName: string | null;
  hasUsername: boolean;
  /** The server reads this channel's public preview on a schedule. */
  live: boolean;
  /** From the Telegram API, when it is configured on the server. */
  title: string | null;
  about: string | null;
  subscribers: number | null;
  profile: { id: number; username: string | null; title: string; type: 'channel' | 'group'; createdAt: string | null; verified: boolean; scam: boolean; fake: boolean } | null;
  profileAt: string | null;
  lastMessageId: number;
  status: WatchStatus;
  source: 'DATASET' | 'LIVE' | 'MANUAL' | 'DISCOVERED';
  depth: number;
  discoveredFrom: string | null;
  discoveredPostId: string | null;
  reason: string | null;
  addedBy: string | null;
  addedAt: string;
  lastScannedAt: string | null;
  lastResult: string | null;
  postsSeen: number;
  flaggedSeen: number;
  url: string | null;
}

export interface WatchlistResponse {
  channels: WatchChannel[];
  links: { from: string; to: string; kind: 'TME_LINK' | 'HANDLE' | 'FORWARDED_FROM'; posts: number; flaggedPosts: number }[];
  counts: Record<WatchStatus | 'LIVE', number>;
  limits: { maxDepth: number; maxChannels: number; intervalMinutes: number };
  scanner: { backgroundScanner: boolean; intervalMinutes: number; busy: boolean; collector: 'telegram_api' | 'public_preview'; lastCycle: { finishedAt: string; channels: number; newPosts: number } | null };
}

export type KeywordStrength = 'ALWAYS' | 'STRONG' | 'WEAK';

export interface CustomKeyword {
  id: number;
  term: string;
  category: CrimeCategory;
  strength: KeywordStrength;
  note: string | null;
  source: 'OFFICER' | 'SUGGESTION';
  addedBy: string;
  addedAt: string;
  active: boolean;
  removedBy: string | null;
  removedAt: string | null;
}

export interface RetroHunt {
  term: string;
  matches: number;
  previouslyUnflagged: number;
  sample: { postId: string; channel: string; flagged: boolean; categories: string[]; excerpt: string }[];
  note: string;
}

export interface KeywordSuggestions {
  suggestions: { term: string; suggestedCategory: CrimeCategory | null; flaggedPosts: number; normalPosts: number; channels: number; missedPosts: number; score: number; why: string }[];
  missedPosts: { postId: string; channel: string; sharedIdentifiers: string[]; excerpt: string }[];
  stats: { flaggedPosts: number; normalPosts: number; missedPosts: number };
  note: string;
}

/** Turns a non-OK response into the server's message (FastAPI `detail`). */
async function errorText(res: Response, fallback: string): Promise<string> {
  try {
    const err = await res.json();
    if (typeof err.detail === 'string') return err.detail;
    if (Array.isArray(err.detail) && err.detail[0]?.msg) return String(err.detail[0].msg);
  } catch {
    /* no JSON body */
  }
  return `${fallback} (${res.status})`;
}

export interface ChannelScanPayload {
  channel: string;
  limit?: number;
}

const ANALYST_KEY = 'prahari.analyst';

/** fetch() for protected /api routes: adds the bearer token and tells the UI when the backend answers 401. */
async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: { ...((init.headers as Record<string, string> | undefined) || {}), ...authHeaders() },
  });
  if (res.status === 401) markTokenRejected();
  return res;
}

/** Free-text name recorded in the audit log. There are no accounts in this prototype, so it is not authenticated. */
export function getAnalystName(): string {
  try {
    return (localStorage.getItem(ANALYST_KEY) || 'analyst').slice(0, 64);
  } catch {
    return 'analyst';
  }
}

export function setAnalystName(name: string): void {
  try {
    localStorage.setItem(ANALYST_KEY, name.trim().slice(0, 64) || 'analyst');
  } catch {
    /* storage unavailable */
  }
}

export interface BatchScanStart {
  batchId: string;
  accepted: number;
  channels: string[];
  skippedPrivate: string[];
  skippedInvalid: string[];
  status: 'SCANNING';
  collector: 'telegram_api' | 'public_preview';
}

export type ScanProgressEvent =
  | {
      type: 'CHANNEL_STATUS';
      channel: string;
      status: 'scanning' | 'active' | 'empty' | 'error';
      batchId: string | null;
      source: 'batch' | 'watchlist';
      new: number;
      duplicates: number;
      read: number;
      error: string | null;
    }
  | { type: 'BATCH_DONE'; batchId: string; channels: number; newPosts: number; failed: string[] };

const scanProgressListeners = new Set<(event: ScanProgressEvent) => void>();

/** Server's description of an uploaded file that holds no posts (a channel list, a list of reports, a plain table). */
export interface NotPostsDetail {
  code: 'NOT_POSTS';
  looksLike: 'reference_list' | 'channel_list' | 'table';
  filename: string;
  columns: string[];
  rows: number;
  channels: string[];
  privateLinks: number;
  message: string;
  /** False for lists of reports: their rows must never be imported as posts. */
  textColumnChoosable: boolean;
}

/** Thrown by ingestFile when the file is not a set of posts; carries the file so it can be re-imported or used. */
export class NotPostsError extends Error {
  constructor(public file: File, public detail: NotPostsDetail) {
    super(detail.message);
    this.name = 'NotPostsError';
  }
}

/** Longest wait for one uploaded file before the import moves on to the next. */
const INGEST_TIMEOUT_MS = 180_000;

export const prahariApi = {
  /**
   * Check if the real Python backend is running
   */
  /** Officer sign-in. Returns the access token and profile, or throws with the server's message. */
  async login(username: string, password: string): Promise<{ accessToken: string; officer: OfficerProfile }> {
    const res = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
      signal: AbortSignal.timeout(75000),
    });
    if (!res.ok) {
      let message = res.status === 401 ? 'Invalid username or password' : `Sign-in failed (${res.status})`;
      try {
        const err = await res.json();
        if (typeof err.detail === 'string') message = err.detail;
      } catch {
        /* keep message */
      }
      throw new Error(message);
    }
    return res.json();
  },

  /** Profile for a bearer token (used to check a pasted legacy service token). Null when it is rejected. */
  async me(token: string): Promise<OfficerProfile | null> {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(75000),
      });
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  },

  /**
   * A token saved before officer logins existed (or by an older version) has no profile in this browser, so
   * rank-gated buttons would stay locked. Ask the backend who the token belongs to and store the answer.
   * A 401 opens the sign-in window; a network error changes nothing (try again later).
   */
  async syncOfficerProfile(): Promise<void> {
    const token = getAccessToken();
    if (!token || getOfficer()) return;
    try {
      const res = await fetch(`${API_BASE_URL}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(75000),
      });
      if (res.ok) setSession(token, (await res.json()) as OfficerProfile);
      else if (res.status === 401) markTokenRejected();
    } catch {
      /* backend asleep or offline: keep the token, retry on the next load */
    }
  },

  async checkHealth(): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE_URL}/health`, { signal: AbortSignal.timeout(10000) });
      return res.ok;
    } catch {
      return false;
    }
  },

  /**
   * Fetch live intercepts feed from real backend
   */
  async getFeed(category: CrimeCategory | 'ALL' = 'ALL'): Promise<InterceptPost[]> {
    try {
      const url = category && category !== 'ALL'
        ? `${API_BASE_URL}/feed?category=${category}&limit=500&flagged=true`
        : `${API_BASE_URL}/feed?limit=500&flagged=true`;
      const res = await apiFetch(url);
      if (!res.ok) throw new Error('Failed to fetch feed');
      return await res.json();
    } catch (e) {
      console.warn('[Prahari API] Falling back to local feed:', e);
      return [];
    }
  },

  /**
   * Scan arbitrary raw text with Python Hinglish/Slang detection engine
   */
  async scanText(payload: ScanTextPayload): Promise<InterceptPost> {
    const res = await apiFetch(`${API_BASE_URL}/scan/text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...geminiHeaders() },
      body: JSON.stringify({ analyst: getAnalystName(), ...payload }),
    });
    if (!res.ok) throw new Error('Text scanning failed');
    return await res.json();
  },

  /**
   * Scrape and scan real Telegram public broadcast channel via web preview
   */
  async scanChannel(payload: ChannelScanPayload): Promise<{ channel: string; scraped_count: number; intercepts: InterceptPost[] }> {
    const res = await apiFetch(`${API_BASE_URL}/scan/channel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...geminiHeaders() },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`Channel scan failed (${res.status})`);
    return await res.json();
  },

  /**
   * Scan up to 50 public channels in the background. Returns at once; posts arrive on the live stream and
   * per-channel progress arrives through onScanProgress().
   */
  async scanBatch(channels: string[], limit = 10): Promise<BatchScanStart> {
    const res = await apiFetch(`${API_BASE_URL}/scan/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channels, limit }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.detail ? String(body.detail) : `Batch scan failed (${res.status})`);
    }
    return await res.json();
  },

  /** Listen for channel progress and batch summaries from the live stream; returns an unsubscribe function. */
  onScanProgress(listener: (event: ScanProgressEvent) => void): () => void {
    scanProgressListeners.add(listener);
    return () => {
      scanProgressListeners.delete(listener);
    };
  },

  /**
   * Ingest exported CSV/JSON dataset file into Python backend
   */
  async ingestFile(
    file: File,
    platform?: Platform,
    /** Column holding the message text, when the officer picks one for a table PRAHARI could not read by itself. */
    textColumn?: string,
  ): Promise<{
    filename: string;
    ingested_count: number;
    duplicates_skipped?: number;
    image_only_skipped?: number;
    /** AI second opinions used for this file (null when no Gemini key was sent). */
    ai?: { checked: number; skipped: number; stoppedBecause: string | null } | null;
    records: InterceptPost[];
  }> {
    const formData = new FormData();
    formData.append('file', file);
    if (platform && platform !== 'UNKNOWN') formData.append('platform', platform);
    formData.append('analyst', getAnalystName());
    if (textColumn) formData.append('text_column', textColumn);
    let res: Response;
    try {
      res = await apiFetch(`${API_BASE_URL}/ingest/file`, {
        method: 'POST',
        headers: geminiHeaders(),
        body: formData,
        signal: AbortSignal.timeout(INGEST_TIMEOUT_MS),
      });
    } catch (err) {
      if (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw new Error(`no reply within ${INGEST_TIMEOUT_MS / 60000} minutes (the server may still finish it; refresh the feed in a minute)`);
      }
      throw new Error('server not reachable');
    }
    if (!res.ok) {
      let message = `File ingestion failed (${res.status})`;
      try {
        const error = await res.json();
        if (error.detail && typeof error.detail === 'object' && error.detail.code === 'NOT_POSTS') {
          throw new NotPostsError(file, error.detail as NotPostsDetail);
        }
        if (error.detail) message = String(error.detail);
      } catch (err) {
        if (err instanceof NotPostsError) throw err;
        // Keep the HTTP status message when the response has no JSON body.
      }
      throw new Error(message);
    }
    const result = await res.json();
    if (result.error) throw new Error(result.error);
    return result;
  },

  /** Upload a screenshot/photo. `ocrText` is the text read in the browser; the server uses its own OCR when it has one. */
  async ingestImage(
    file: File,
    opts: { channel?: string; platform?: Platform; ocrText?: string; districtId?: string; sourceTimestamp?: string } = {}
  ): Promise<InterceptPost> {
    const formData = new FormData();
    formData.append('file', file);
    if (opts.channel) formData.append('channel', opts.channel);
    if (opts.platform) formData.append('platform', opts.platform);
    if (opts.ocrText) formData.append('ocrText', opts.ocrText);
    if (opts.districtId) formData.append('districtId', opts.districtId);
    if (opts.sourceTimestamp) formData.append('sourceTimestamp', opts.sourceTimestamp);
    formData.append('analyst', getAnalystName());
    const res = await apiFetch(`${API_BASE_URL}/ingest/image`, { method: 'POST', headers: geminiHeaders(), body: formData });
    if (!res.ok) {
      let message = `Image upload failed (${res.status})`;
      try {
        const error = await res.json();
        if (error.detail) message = String(error.detail);
      } catch {
        // keep the status message
      }
      throw new Error(message);
    }
    return await res.json();
  },

  /** Re-hash the stored text on the backend and compare with the digest recorded at capture. */
  async verifyHash(postId: string): Promise<{ result?: VerifyResult; status: 'ok' | 'not_found' | 'offline' }> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/dossier/${encodeURIComponent(postId)}/verify?analyst=${encodeURIComponent(getAnalystName())}`, {
        method: 'POST',
        signal: AbortSignal.timeout(20000),
      });
      if (res.status === 404) return { status: 'not_found' };
      if (!res.ok) return { status: 'offline' };
      return { status: 'ok', result: await res.json() };
    } catch {
      return { status: 'offline' };
    }
  },

  /** Change a case status. `error` carries the server's reason, e.g. a rank check (403). */
  async setStatus(postId: string, status: AnalystStatus, note: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/posts/${encodeURIComponent(postId)}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, note }),
      });
      if (res.ok) return { ok: true };
      let error = `Status change failed (${res.status})`;
      try {
        const err = await res.json();
        if (typeof err.detail === 'string') error = err.detail;
      } catch {
        /* keep message */
      }
      return { ok: false, error };
    } catch {
      return { ok: false, error: 'Backend not reachable' };
    }
  },

  async getAudit(limit = 8): Promise<AuditEntry[] | null> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/audit?limit=${limit}`);
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  },

  async verifyAuditChain(): Promise<AuditChainStatus | null> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/audit/verify`);
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  },

  /**
   * Download the alerts as CSV or JSON. A plain link cannot send the access token, so the file is fetched
   * with the Authorization header and handed to the browser as a download (the server sets the file name).
   */
  async downloadExport(format: 'csv' | 'json', filters: { risk?: string; status?: string } = {}): Promise<boolean> {
    const q = new URLSearchParams({ format, analyst: getAnalystName() });
    if (filters.risk && filters.risk !== 'ALL') q.set('risk', filters.risk);
    if (filters.status && filters.status !== 'ALL') q.set('status', filters.status);
    try {
      const res = await apiFetch(`${API_BASE_URL}/export?${q.toString()}`);
      if (!res.ok) return false;
      const disposition = res.headers.get('Content-Disposition') || '';
      const name = /filename="([^"]+)"/.exec(disposition)?.[1] || `prahari_alerts.${format}`;
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    } catch {
      return false;
    }
  },

  /** Ask the backend to verify the saved Gemini key (lists models; no usage charged). */
  async checkGeminiKey(): Promise<{
    valid: boolean;
    reason: string;
    generation?: { ok: boolean; model?: string; sample?: string; confidence?: number; status?: string; tried?: string[]; available?: string[] };
  }> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/gemini/check`, {
        method: 'POST',
        headers: geminiHeaders(),
        signal: AbortSignal.timeout(75000),
      });
      return await res.json();
    } catch {
      return { valid: false, reason: 'Backend unreachable' };
    }
  },

  /**
   * Fetch dynamically correlated Entity Graph from Python Graph Engine
   */
  async getGraph(): Promise<{ nodes: EntityNode[]; edges: EntityEdge[] } | null> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/graph`);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  },

  /** One stored post (dossier record). Null when missing or offline. */
  async getPost(postId: string): Promise<InterceptPost | null> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/dossier/${encodeURIComponent(postId)}`);
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  },

  /** Station Ed25519 public key (public endpoint). Null when the backend is unreachable. */
  async getPublicKey(): Promise<{ keyId: string; publicKey: string; algorithm: string } | null> {
    try {
      const res = await fetch(`${API_BASE_URL}/pubkey`, { signal: AbortSignal.timeout(20000) });
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  },

  /**
   * E-mail a dossier PDF to a higher authority (SMTP on the server, or a logged dry run when SMTP is not set up).
   * `offline: true` means the backend could not be reached at all.
   */
  /** Stored post counts per district id ("unknown" = no district); null when the backend is unreachable. */
  async getDistrictCounts(): Promise<{ id: string; flaggedCount: number }[] | null> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/districts`, { signal: AbortSignal.timeout(8000) });
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  },

  /** Six-axis fingerprint of an identifier over every stored post; null when the backend is unreachable. */
  async getEntityFingerprint(value: string): Promise<import('../utils/entityFingerprint').EntityFingerprint | null> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/entity/${encodeURIComponent(value)}/fingerprint`, { signal: AbortSignal.timeout(8000) });
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  },

  /** Cited factual summary of a post for the report; null when the backend is unreachable or the post is unknown. */
  async getDossierSummary(postId: string): Promise<FactualSummary | null> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/dossier/${encodeURIComponent(postId)}/summary`, { signal: AbortSignal.timeout(8000) });
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  },

  async dispatchDossierEmail(postId: string, payload: DispatchPayload): Promise<{ ok: boolean; result?: DispatchResult; error?: string; offline?: boolean }> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/dossier/${encodeURIComponent(postId)}/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(90000),
      });
      if (res.ok) return { ok: true, result: await res.json() };
      let error = `Dispatch failed (${res.status})`;
      try {
        const err = await res.json();
        if (typeof err.detail === 'string') error = err.detail;
        else if (Array.isArray(err.detail) && err.detail[0]?.msg) error = String(err.detail[0].msg);
      } catch {
        /* keep status message */
      }
      return { ok: false, error };
    } catch {
      return { ok: false, offline: true, error: 'Backend not reachable' };
    }
  },

  /** Channel watchlist with discovery trail and scanner status. Null when offline. */
  async getWatchlist(): Promise<WatchlistResponse | null> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/watchlist`);
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  },

  /** Upload a .txt list of channel links (INSPECTOR+); reading of the new channels starts on the server. */
  async importChannelList(file: File): Promise<{ ok: boolean; result?: { added: string[]; alreadyTracked: string[]; reactivated: string[]; skipped: { line: number; value: string; reason: string }[]; readingStarted: boolean; collector: string }; error?: string }> {
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiFetch(`${API_BASE_URL}/watchlist/import-list`, { method: 'POST', body: form });
      if (!res.ok) return { ok: false, error: await errorText(res, 'Could not import the list') };
      return { ok: true, result: await res.json() };
    } catch {
      return { ok: false, error: 'Backend not reachable' };
    }
  },

  async addWatchChannel(handle: string, reason: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/watchlist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle, reason }),
      });
      return res.ok ? { ok: true } : { ok: false, error: await errorText(res, 'Could not add channel') };
    } catch {
      return { ok: false, error: 'Backend not reachable' };
    }
  },

  /** Track every channel waiting for review (or the given ones); INSPECTOR+. Reading them starts on the server. */
  async approveCandidates(handles?: string[]): Promise<{ ok: boolean; result?: { approved: string[]; stillToReview: number; limitReached: boolean; maxChannels: number; readingStarted: boolean }; error?: string }> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/watchlist/approve-candidates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(handles ? { handles } : {}),
      });
      if (!res.ok) return { ok: false, error: await errorText(res, 'Could not track the channels') };
      return { ok: true, result: await res.json() };
    } catch {
      return { ok: false, error: 'Backend not reachable' };
    }
  },

  async setWatchLive(key: string, live: boolean): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/watchlist/${encodeURIComponent(key)}/live`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ live }),
      });
      return res.ok ? { ok: true } : { ok: false, error: await errorText(res, 'Could not change live reading') };
    } catch {
      return { ok: false, error: 'Backend not reachable' };
    }
  },

  async setWatchStatus(key: string, status: 'ACTIVE' | 'PAUSED' | 'REMOVED'): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/watchlist/${encodeURIComponent(key)}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      return res.ok ? { ok: true } : { ok: false, error: await errorText(res, 'Could not change status') };
    } catch {
      return { ok: false, error: 'Backend not reachable' };
    }
  },

  /** Scan one channel now (waits), or start a background scan of all due channels when `handle` is omitted. */
  async scanWatchlist(handle?: string): Promise<{ ok: boolean; message?: string; error?: string }> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/watchlist/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(handle ? { handle } : {}),
        signal: AbortSignal.timeout(120000),
      });
      if (!res.ok) return { ok: false, error: await errorText(res, 'Scan failed') };
      const body = await res.json();
      if (body.started) return { ok: true, message: body.message };
      const r = body.results?.[0];
      return { ok: true, message: r ? (r.error ? `Could not read ${r.handle}: ${r.error}` : `${r.handle}: ${r.new} new, ${r.duplicates} already stored`) : 'Done' };
    } catch {
      return { ok: false, error: 'Backend not reachable' };
    }
  },

  async getKeywords(): Promise<{ keywords: CustomKeyword[]; categories: CrimeCategory[]; strengths: Record<KeywordStrength, string> } | null> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/keywords`);
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  },

  async addKeyword(payload: { term: string; category: string; strength: KeywordStrength; note?: string; source?: 'OFFICER' | 'SUGGESTION' }): Promise<{ ok: boolean; keyword?: CustomKeyword; retroHunt?: RetroHunt; error?: string }> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/keywords`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return { ok: false, error: await errorText(res, 'Could not add keyword') };
      return { ok: true, ...(await res.json()) };
    } catch {
      return { ok: false, error: 'Backend not reachable' };
    }
  },

  async removeKeyword(id: number): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/keywords/${id}`, { method: 'DELETE' });
      return res.ok ? { ok: true } : { ok: false, error: await errorText(res, 'Could not remove keyword') };
    } catch {
      return { ok: false, error: 'Backend not reachable' };
    }
  },

  async getKeywordSuggestions(): Promise<KeywordSuggestions | null> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/keywords/suggestions?limit=25`);
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  },

  async dismissKeywordSuggestion(term: string): Promise<boolean> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/keywords/suggestions/dismiss`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ term }),
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  /** Risk-scored alerts with evidence seal. Returns null when the backend is unreachable. */
  async getAlerts(): Promise<ThreatAlert[] | null> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/alerts?limit=100`);
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  },

  /** Upload cybercrime complaint exports (Suspect Repository CSVs). Kept on the server only; never in the site. */
  async uploadComplaints(files: File[], adminToken?: string): Promise<{ files: number; rows: number; errors: string[]; summary: ComplaintSummary }> {
    const form = new FormData();
    files.forEach((f) => form.append('files', f));
    form.append('analyst', getAnalystName());
    const headers: Record<string, string> = {};
    if (adminToken) headers['X-Admin-Token'] = adminToken;
    const res = await apiFetch(`${API_BASE_URL}/complaints/upload`, { method: 'POST', headers, body: form });
    if (!res.ok) {
      let message = `Upload failed (${res.status})`;
      try {
        const err = await res.json();
        if (err.detail) message = String(err.detail);
      } catch {
        /* keep status message */
      }
      throw new Error(message);
    }
    return res.json();
  },

  async getComplaintSummary(): Promise<ComplaintSummary | null> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/complaints/summary`);
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  },

  async clearComplaints(adminToken?: string): Promise<boolean> {
    try {
      const headers: Record<string, string> = {};
      if (adminToken) headers['X-Admin-Token'] = adminToken;
      const res = await apiFetch(`${API_BASE_URL}/complaints?analyst=${encodeURIComponent(getAnalystName())}`, { method: 'DELETE', headers });
      return res.ok;
    } catch {
      return false;
    }
  },

  /** Near-duplicate / coordinated ad groups. Returns null when the backend is unreachable. */
  async getCoordinated(): Promise<CoordinatedGroup[] | null> {
    try {
      const res = await apiFetch(`${API_BASE_URL}/coordinated`);
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  },

  /**
   * Subscribe to real-time WebSocket stream for new intercepts
   */
  subscribeToStream(onNewIntercept: (post: InterceptPost) => void): () => void {
    let ws: WebSocket | null = null;
    let isClosed = false;

    const connect = () => {
      try {
        ws = new WebSocket(WS_URL);

        ws.onopen = () => {
          // Browsers cannot send an Authorization header on a WebSocket, so the token is the first message.
          ws?.send(JSON.stringify({ type: 'auth', token: getAccessToken() }));
          console.log('[Prahari Stream] Connected to live OSINT WebSocket');
        };

        ws.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (data.type === 'NEW_INTERCEPT' && data.data) {
              onNewIntercept(data.data as InterceptPost);
            } else if (data.type === 'CHANNEL_STATUS' || data.type === 'BATCH_DONE') {
              scanProgressListeners.forEach((l) => l(data as ScanProgressEvent));
            }
          } catch (err) {
            console.error('[Prahari Stream] Parse error:', err);
          }
        };

        ws.onclose = (event) => {
          if (event.code === 1008) {
            // Token missing or rejected: stop retrying; the token bar reloads the page once a new one is saved.
            markTokenRejected();
            return;
          }
          if (!isClosed) {
            setTimeout(connect, 3000);
          }
        };

        ws.onerror = () => {
          if (ws) ws.close();
        };
      } catch {
        // Ignored
      }
    };

    connect();

    return () => {
      isClosed = true;
      if (ws) ws.close();
    };
  },
};
