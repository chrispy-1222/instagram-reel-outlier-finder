// filter.js
// ---------------------------------------------------------------------------
// The HARD NUMERIC FILTER (spec Section 4). This runs BEFORE any AI, because
// it's free and instant. It throws out the obvious non-outliers so we only
// pay Claude to judge the handful of videos that already look special.
//
// Order matters (spec): zero-engagement → absolute floor → account outlier.
// ---------------------------------------------------------------------------

import { THRESHOLDS } from './config.js';

/**
 * Decide whether a single reel passes the numeric filters, given its account's
 * baseline. Returns a verdict object with a human-readable reason so you can
 * see exactly WHY each reel passed or failed when validating thresholds.
 *
 * @param {object} reel      a normalized reel (must include .views, .likes,
 *                           .comments, .engagementRate, .likesHidden)
 * @param {object} baseline  output of computeBaseline() for this reel's account
 * @returns {{ pass: boolean, reason: string, outlierViewsMultiple: number,
 *             outlierEngagementMultiple: number }}
 */
export function passesHardFilter(reel, baseline) {
  const t = THRESHOLDS;

  // 0. If like counts are hidden, we can't compute engagement reliably — skip.
  //    (spec: "If like counts are hidden on a reel, skip it")
  if (reel.likesHidden) {
    return fail('like count hidden — can\'t compute engagement reliably');
  }

  // 1. Zero-engagement exclusion (spec enforces this explicitly).
  const totalEngagement = (reel.likes || 0) + (reel.comments || 0) + (reel.shares || 0);
  if ((reel.likes || 0) <= 0 || totalEngagement <= 0) {
    return fail('zero likes / zero engagement');
  }

  // 2. Absolute floor: must clear BOTH views and engagement-rate minimums.
  if (reel.views < t.VIEWS_FLOOR) {
    return fail(`views ${fmt(reel.views)} below floor ${fmt(t.VIEWS_FLOOR)}`);
  }
  if (reel.engagementRate < t.ENGAGEMENT_RATE_FLOOR) {
    return fail(`engagement ${reel.engagementRate.toFixed(1)}% below floor ${t.ENGAGEMENT_RATE_FLOOR}%`);
  }

  // 3. Account outlier: must beat the account's own typical performance.
  //    We guard against a 0 baseline (e.g. brand-new account) by treating a
  //    0 median as "no bar to clear" for that dimension.
  const viewsMultiple = baseline.medianViews > 0 ? reel.views / baseline.medianViews : Infinity;
  const engMultiple =
    baseline.medianEngagementRate > 0 ? reel.engagementRate / baseline.medianEngagementRate : Infinity;

  if (viewsMultiple < t.OUTLIER_VIEWS_MULTIPLE) {
    return fail(
      `only ${viewsMultiple.toFixed(1)}x account median views (need ${t.OUTLIER_VIEWS_MULTIPLE}x)`,
      viewsMultiple,
      engMultiple
    );
  }
  if (engMultiple < t.OUTLIER_ENGAGEMENT_MULTIPLE) {
    return fail(
      `only ${engMultiple.toFixed(1)}x account median engagement (need ${t.OUTLIER_ENGAGEMENT_MULTIPLE}x)`,
      viewsMultiple,
      engMultiple
    );
  }

  // Passed everything.
  return {
    pass: true,
    reason: `${viewsMultiple.toFixed(1)}x median views, ${engMultiple.toFixed(1)}x median engagement`,
    outlierViewsMultiple: viewsMultiple,
    outlierEngagementMultiple: engMultiple,
  };
}

// --- tiny internal helpers --------------------------------------------------
function fail(reason, outlierViewsMultiple = 0, outlierEngagementMultiple = 0) {
  return { pass: false, reason, outlierViewsMultiple, outlierEngagementMultiple };
}

function fmt(n) {
  return Number(n).toLocaleString('en-US');
}
