// selftest.js
// ---------------------------------------------------------------------------
// Validate the FILTERING + RANKING logic with NO internet, NO API keys, and
// NO cost. We feed in fabricated reels (shaped like real Apify output) and
// watch how the numeric filter and ranking behave. This is the cheapest way
// for the team to sanity-check the thresholds in config.js before we point
// the tool at real accounts.
//
// Run it:   npm run selftest
// ---------------------------------------------------------------------------

import { normalizeReel } from './normalize.js';
import { computeBaseline } from './metrics.js';
import { passesHardFilter } from './filter.js';
import { rankResults } from './rank.js';

// --- Build a fake restaurant account: lots of "normal" reels + a few special.
// Fields below mimic the raw Apify reel scraper (videoPlayCount, likesCount …).
function raw({ views, likes, comments, shares = 5, caption = '', i = 0, pinned = false, viewKey = 'videoPlayCount' }) {
  return {
    id: `reel_${i}_${views}`,
    shortCode: `sc_${i}`,
    [viewKey]: views,
    likesCount: likes,
    commentsCount: comments,
    sharesCount: shares,
    caption,
    ownerUsername: 'demo_ramen_house',
    ownerFullName: 'Demo Ramen House',
    timestamp: new Date(2026, 0, 1 + i).toISOString(),
    isPinned: pinned,
  };
}

const rawReels = [
  // --- 10 "normal" reels: ~10k views, ~4% engagement (the account's baseline) ---
  ...Array.from({ length: 10 }, (_, i) =>
    raw({ i, views: 9000 + i * 400, likes: 380, comments: 18, shares: 6, caption: 'daily bowl' })
  ),

  // --- the OUTLIER we WANT to surface: 60× views, strong engagement ---
  raw({ i: 20, views: 600_000, likes: 60_000, comments: 3000, shares: 1500, caption: 'spicy miso ramen went viral 🍜' }),

  // --- outlier-worthy reel but SHARES ARE HIDDEN (-1): should still pass via the
  //     (likes+comments)/views fallback, flagged "approx" ---
  raw({ i: 21, views: 500_000, likes: 50_000, comments: 2000, shares: -1, caption: 'tonkotsu broth, 18hr simmer' }),

  // --- big views but LOW engagement → fails the 5% absolute floor ---
  raw({ i: 22, views: 200_000, likes: 5000, comments: 100, shares: 50, caption: 'reposted clip' }),

  // --- ZERO engagement → dropped explicitly ---
  raw({ i: 23, views: 300_000, likes: 0, comments: 0, shares: 0, caption: 'no engagement' }),

  // --- HIDDEN like count (-1) → skipped (can't compute reliably) ---
  raw({ i: 24, views: 400_000, likes: -1, comments: 1500, shares: 100, caption: 'likes hidden' }),

  // --- play count is 0 but view count exists → fallback should read 12,000 views ---
  { ...raw({ i: 25, views: 0, likes: 50, comments: 2, shares: 1, caption: 'play count quirk' }), videoViewCount: 12_000 },
];

// --- Normalize everything (this also exercises the -1 → null sentinel logic) ---
const reels = rawReels.map((item) => normalizeReel(item)).sort((a, b) => b.postedAtMs - a.postedAtMs);

console.log('\n=== SELF-TEST: filtering logic on fabricated data (no API, no cost) ===\n');

// Show the normalized view of the two tricky reels to prove sentinel handling.
const hiddenShares = reels.find((r) => r.caption.includes('18hr'));
const hiddenLikes = reels.find((r) => r.caption.includes('likes hidden'));
const playQuirk = reels.find((r) => r.caption.includes('play count quirk'));
console.log('Sentinel checks (raw -1 / 0 → handled):');
console.log(`  hidden shares  → shares=${hiddenShares.shares} (null), engagementApprox=${hiddenShares.engagementApprox}`);
console.log(`  hidden likes   → likes=${hiddenLikes.likes} (null), likesHidden=${hiddenLikes.likesHidden}`);
console.log(`  play-count 0   → views fell back to ${playQuirk.views.toLocaleString()} (videoViewCount)\n`);

// --- Run the numeric filter on every reel and show pass/fail + reason ---
const survivors = [];
console.log('Per-reel filter verdicts:');
for (const reel of reels) {
  const baseline = computeBaseline(reels, reel.id);
  const v = passesHardFilter(reel, baseline);
  const tag = v.pass ? '✅ PASS' : '⛔ drop';
  console.log(`  ${tag}  ${String(reel.views).padStart(7)} views, ${reel.engagementRate.toFixed(1)}% eng — ${v.reason}`);
  if (v.pass) survivors.push({ reel, baseline, verdict: v });
}

// --- Pretend Claude scored relevance, then rank ---
const scored = survivors.map((s, idx) => ({
  accountHandle: s.reel.accountHandle,
  views: s.reel.views,
  engagementRate: s.reel.engagementRate,
  outlierViewsMultiple: s.verdict.outlierViewsMultiple,
  baselineConfidence: s.baseline.confidence,
  relevanceScore: idx === 0 ? 0.95 : 0.8, // fabricated relevance
  whyMatched: 'demo',
  url: s.reel.url,
}));

const ranked = rankResults(scored);
console.log('\nRanked survivors (outlier × reach × relevance):');
ranked.forEach((r, i) => {
  console.log(`  #${i + 1}  ${r.views.toLocaleString()} views · ${r.outlierViewsMultiple.toFixed(0)}× median · score ${r.rankScore.toFixed(3)}`);
});

// --- Assertions: fail loudly if the logic regresses ---
const expectPass = 2; // the viral reel + the hidden-shares reel
if (survivors.length !== expectPass) {
  console.error(`\n❌ SELF-TEST FAILED: expected ${expectPass} survivors, got ${survivors.length}`);
  process.exit(1);
}
if (!hiddenShares.engagementApprox) {
  console.error('\n❌ SELF-TEST FAILED: hidden-shares reel should be flagged engagementApprox');
  process.exit(1);
}
if (playQuirk.views !== 12_000) {
  console.error('\n❌ SELF-TEST FAILED: play-count fallback did not read videoViewCount');
  process.exit(1);
}
console.log('\n✅ SELF-TEST PASSED — filtering + ranking behave as specified.\n');
