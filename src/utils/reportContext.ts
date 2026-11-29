import { InterceptPost } from '../types';
import { prahariApi } from '../services/api';
import { getOfficer } from '../services/accessToken';
import type { DossierPdfOptions } from './pdfGenerator';
import { getFactualSummary } from './factualSummary';

/**
 * Collects what the Section 63 report needs beyond the post itself: the signed-in officer (Part A),
 * a fresh server verification of hash + chain + signature (Part B), the station public key, and the alert risk.
 * Every lookup is best-effort: an offline backend just leaves those parts blank / "not checked".
 */
export async function collectReportContext(post: InterceptPost, casePosts: InterceptPost[] = []): Promise<DossierPdfOptions> {
  const [verifyOut, publicKey, alerts, summary] = await Promise.all([
    prahariApi.verifyHash(post.id),
    prahariApi.getPublicKey(),
    prahariApi.getAlerts(),
    getFactualSummary(post, casePosts),
  ]);
  const alert = alerts?.find((a) => a.postId === post.id);
  return {
    officer: getOfficer(),
    verification: verifyOut.status === 'ok' && verifyOut.result ? verifyOut.result : null,
    publicKey: publicKey ? { keyId: publicKey.keyId, publicKey: publicKey.publicKey } : null,
    risk: alert ? { level: alert.riskLevel, score: alert.riskScore } : null,
    summary,
  };
}
