// rank.js
// ---------------------------------------------------------------------------
// RANKING (spec Section 5 "Ranking"): among the videos that survived the
// numeric filter AND the AI relevance check, sort the best to the top.
//
// The spec asks for a blend of:
//   - outlier multiple   (how far above the account's median it performed)
//   - absolute performance (raw views — a 2M-view hit beats a 120k one)
//   - relevance score    (how well it matches the topic, 0..1 from Claude)
//
// We turn each into a 0..1 sub-score and combine with weights. The weights
// are exposed here so your team can re-balance after eyeballing results.
// ---------------------------------------------------------------------------

export const RANK_WEIGHTS = {
  outlierMultiple: 0.4, // reward "way above its own normal"
  absolutePerformance: 0.3, // reward big raw reach
  relevance: 0.3, // reward strong topic match
};

/**
 * Attach a numeric rankScore to each result and return them sorted high→low.
 * Sub-scores are normalized RELATIVE TO THIS RESULT SET so one runaway video
 * doesn't crush the scale for everyone else.
 *
 * Baseline-confidence "low" reels are nudged down (spec: "still show, but rank
 * lower") via a small penalty multiplier.
 *
 * @param {Array} results each item needs: outlierViewsMultiple, views,
 *                        relevanceScore, baselineConfidence
 */
export function rankResults(results) {
  if (results.length === 0) return [];

  const maxMultiple = Math.max(...results.map((r) => r.outlierViewsMultiple || 0), 1);
  const maxViews = Math.max(...results.map((r) => r.views || 0), 1);

  const scored = results.map((r) => {
    const outlierSub = (r.outlierViewsMultiple || 0) / maxMultiple;
    const absoluteSub = (r.views || 0) / maxViews;
    const relevanceSub = clamp01(r.relevanceScore ?? 0);

    let score =
      RANK_WEIGHTS.outlierMultiple * outlierSub +
      RANK_WEIGHTS.absolutePerformance * absoluteSub +
      RANK_WEIGHTS.relevance * relevanceSub;

    // Low-confidence baselines rank lower but are not removed.
    if (r.baselineConfidence === 'low') score *= 0.85;

    return { ...r, rankScore: score };
  });

  return scored.sort((a, b) => b.rankScore - a.rankScore);
}

function clamp01(x) {
  return Math.max(0, Math.min(1, Number(x) || 0));
}
