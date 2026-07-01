// metrics.js
// ---------------------------------------------------------------------------
// Pure math helpers: engagement rate, median, and per-account baselines.
// "Pure" means these functions just take numbers in and give numbers out —
// no scraping, no AI — so they're easy to reason about and test.
// ---------------------------------------------------------------------------

import { THRESHOLDS } from './config.js';

/**
 * Engagement rate as a PERCENT, per the spec:
 *   (likes + comments + shares) / views * 100
 *
 * Edge cases (spec Section 4):
 *  - If shares are missing, fall back to (likes + comments)/views and the
 *    caller flags the reel as engagement_approx.
 *  - If views is 0/unknown, rate is 0 (the reel will fail the floor anyway).
 *
 * @returns {{ rate: number, approx: boolean }}
 */
export function engagementRate({ views, likes, comments, shares }) {
  const v = Number(views) || 0;
  if (v <= 0) return { rate: 0, approx: false };

  const l = Number(likes) || 0;
  const c = Number(comments) || 0;

  // shares may be null/undefined → approximate without them, and flag it.
  const sharesMissing = shares === null || shares === undefined;
  const s = sharesMissing ? 0 : Number(shares) || 0;

  const rate = ((l + c + s) / v) * 100;
  return { rate, approx: sharesMissing };
}

/** Median of a list of numbers. Returns 0 for an empty list. */
export function median(numbers) {
  const xs = numbers.filter((n) => typeof n === 'number' && !Number.isNaN(n)).sort((a, b) => a - b);
  if (xs.length === 0) return 0;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 === 0 ? (xs[mid - 1] + xs[mid]) / 2 : xs[mid];
}

/**
 * Compute an account's "baseline" — the typical views and engagement rate of
 * its recent reels. This is what makes a video an OUTLIER: we compare each
 * reel against its own account's normal performance, not against the world.
 *
 * Spec Section 4 "Baseline rules":
 *  - Use up to the last 30 reels.
 *  - EXCLUDE the candidate video itself, pinned reels, and trial reels.
 *  - Need >= 10 reels for a confident baseline; fewer => baseline_confidence: low.
 *
 * @param {Array} reels      normalized reels for ONE account
 * @param {string} candidateId  id of the reel we're judging (excluded from baseline)
 * @returns {{ medianViews, medianEngagementRate, sampleSize, confidence }}
 */
export function computeBaseline(reels, candidateId) {
  const eligible = reels
    .filter((r) => r.id !== candidateId) // exclude the candidate itself
    .filter((r) => !r.isPinned) // exclude pinned reels
    .filter((r) => !r.isTrial) // exclude trial reels (when detectable)
    .slice(0, THRESHOLDS.BASELINE_RECENT_REELS); // most recent N

  const views = eligible.map((r) => r.views).filter((v) => typeof v === 'number' && v > 0);
  const rates = eligible.map((r) => r.engagementRate).filter((x) => typeof x === 'number');

  const sampleSize = eligible.length;
  return {
    medianViews: median(views),
    medianEngagementRate: median(rates),
    sampleSize,
    confidence: sampleSize >= THRESHOLDS.MIN_REELS_FOR_BASELINE ? 'high' : 'low',
  };
}
