// normalize.js
// ---------------------------------------------------------------------------
// Turns ONE raw item from the Apify reel scraper into the clean, predictable
// "reel" shape the rest of our code expects.
//
// Why this file exists (spec Section 12): scrapers are fragile and their field
// names drift. By funneling every raw item through here, the rest of the app
// never sees Apify's quirks. If a field name changes or we swap actors, we fix
// it in ONE place.
//
// The big gotcha (confirmed in research): the actor returns -1 (and sometimes
// 0) to mean "hidden / unknown" for views, likes, and shares. If we let a -1
// through, the engagement math would treat it as a real value. So we convert
// those sentinels to `null` HERE, and our metrics/filter code already knows
// that `null` means "missing" (and falls back accordingly, per spec Section 4).
// ---------------------------------------------------------------------------

import { engagementRate } from './metrics.js';

/**
 * Read a numeric field, mapping the actor's "hidden/unknown" sentinels to null.
 * -1 is the documented hidden-metric sentinel. null/undefined/NaN → null too.
 * NOTE: a real 0 is preserved (e.g. a reel genuinely has 0 shares).
 */
function num(x) {
  if (x === null || x === undefined) return null;
  const n = Number(x);
  if (Number.isNaN(n)) return null;
  if (n === -1) return null; // hidden-metric sentinel
  return n;
}

/** Views = play count, falling back to view count; 0/unknown → 0. */
function pickViews(item) {
  const play = num(item.videoPlayCount);
  if (play && play > 0) return play;
  const view = num(item.videoViewCount);
  if (view && view > 0) return view;
  return 0; // unknown/zero — will fail the views floor anyway, and is excluded from baselines
}

/** Shares can arrive under a few different keys; any may be missing/hidden. */
function pickShares(item) {
  // Try the most likely key first, then known alternates across the IG scraper family.
  for (const key of ['sharesCount', 'reshareCount', 'shareCount']) {
    if (key in item) return num(item[key]); // num() maps -1/hidden → null
  }
  return null; // shares not included (e.g. plan without includeSharesCount)
}

/** Transcript may be under `transcript` or `videoTranscript`; often empty. */
function pickTranscript(item) {
  return item.transcript ?? item.videoTranscript ?? '';
}

/**
 * Convert a raw Apify reel item into our normalized shape.
 * @param {object} item  one dataset item from the reel scraper
 * @param {object} [accountMeta]  optional extra account info (e.g. bio) we
 *                                gathered elsewhere, since the reel scraper
 *                                does NOT return the profile bio.
 */
export function normalizeReel(item, accountMeta = {}) {
  const views = pickViews(item);
  const likes = num(item.likesCount);
  const comments = num(item.commentsCount);
  const shares = pickShares(item);

  // engagementRate() handles missing shares (→ approx) and 0 views.
  const { rate, approx } = engagementRate({ views, likes, comments, shares });

  const timestamp = item.timestamp || item.takenAt || null;
  const postedAtMs = timestamp ? Date.parse(timestamp) : 0;

  return {
    // identity
    id: String(item.id ?? item.shortCode ?? item.url ?? ''),
    shortCode: item.shortCode || null,
    url: item.url || (item.shortCode ? `https://www.instagram.com/reel/${item.shortCode}/` : ''),
    thumbnailUrl: item.displayUrl || null,

    // account
    accountHandle: item.ownerUsername || accountMeta.handle || '',
    accountName: item.ownerFullName || accountMeta.name || '',
    bio: accountMeta.bio || '', // reel scraper does NOT provide bio; comes from profile scraper later

    // metrics (numbers, or null when hidden/unknown)
    views,
    likes,
    comments,
    shares,
    engagementRate: rate, // percent
    engagementApprox: approx, // true when shares were missing (spec flag)
    likesHidden: likes === null, // spec: if likes hidden, skip the reel

    // content for the AI relevance step
    caption: item.caption || '',
    transcript: pickTranscript(item),

    // timing + flags used by the baseline rules
    postedAt: timestamp,
    postedAtMs,
    isPinned: Boolean(item.isPinned), // exclude from baseline (spec)
    isTrial: Boolean(item.isTrial), // exclude when detectable (key unconfirmed → may be no-op)
  };
}
