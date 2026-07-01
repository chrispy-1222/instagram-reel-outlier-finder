// smoke-test.js  — PHASE 0
// ---------------------------------------------------------------------------
// Goal: prove the data pipeline works. We scrape ONE public restaurant account
// and print each recent reel's metrics (views, likes, comments, shares,
// caption) plus whether a transcript came through. If this prints real
// numbers, Apify is wired up correctly and we're ready for Phase 1.
//
// Run it:   npm run smoke
//   or:     npm run smoke -- nobu        (pass any handle or profile URL)
// ---------------------------------------------------------------------------

import { fetchAccountReels } from './apify.js';
import { APIFY_COST_PER_1K_REELS } from './config.js';

const DEFAULT_HANDLE = 'eataly'; // a public food business; override on the command line
const HOW_MANY = 6; // keep the smoke test small + cheap

async function main() {
  const handle = process.argv[2] || DEFAULT_HANDLE;

  console.log('\n=== PHASE 0 SMOKE TEST — Apify → reels ===');
  console.log(`Scraping the ${HOW_MANY} most recent reels for @${handle} ...`);
  console.log('(first run can take 30–90s while Apify spins up)\n');

  const { reels, rawCount, warnings, runId } = await fetchAccountReels(handle, {
    limit: HOW_MANY,
    includeTranscript: true,
    includeShares: true,
  });

  if (reels.length === 0) {
    console.log('No reels came back.');
    warnings.forEach((w) => console.log(`  ⚠ ${w}`));
    return;
  }

  const acct = reels[0];
  console.log(`Account: ${acct.accountName || '(name unknown)'}  @${acct.accountHandle}`);
  console.log(`Reels returned: ${reels.length}   (Apify run id: ${runId})\n`);

  reels.forEach((r, i) => {
    console.log(`--- Reel ${i + 1} -------------------------------------------------`);
    console.log(`  views:      ${fmt(r.views)}`);
    console.log(`  likes:      ${fmt(r.likes)}`);
    console.log(`  comments:   ${fmt(r.comments)}`);
    console.log(`  shares:     ${r.shares === null ? 'hidden / not returned' : fmt(r.shares)}`);
    console.log(
      `  engagement: ${r.engagementRate.toFixed(2)}%${r.engagementApprox ? '  (approx — shares missing)' : ''}`
    );
    console.log(`  caption:    ${truncate(r.caption, 100) || '(none)'}`);
    console.log(`  transcript: ${r.transcript ? `${r.transcript.length} chars` : '(none — music-only or not returned)'}`);
    console.log(`  posted:     ${r.postedAt || '(unknown)'}`);
    console.log(`  link:       ${r.url}`);
  });

  // Friendly cost estimate.
  const est = (rawCount / 1000) * APIFY_COST_PER_1K_REELS;
  console.log('\n--- summary ---------------------------------------------------');
  console.log(`Scraped ${rawCount} reels · est. ~$${est.toFixed(4)} (reel scraping only)`);
  console.log('Note: transcripts add a small per-audio-minute Apify charge not included above.');
  warnings.forEach((w) => console.log(`⚠ ${w}`));

  console.log('\n✅ Pipeline works: Apify returned reels with metrics. Ready for Phase 1.\n');
}

// --- tiny formatting helpers ----------------------------------------------
function fmt(n) {
  if (n === null || n === undefined) return 'n/a';
  return Number(n).toLocaleString('en-US');
}
function truncate(s, n) {
  if (!s) return '';
  const clean = String(s).replace(/\s+/g, ' ').trim();
  return clean.length > n ? clean.slice(0, n) + '…' : clean;
}

main().catch((err) => {
  console.error('\n❌ Smoke test failed:\n');
  console.error(err.message || err);
  console.error('\nCommon causes:');
  console.error('  • APIFY_TOKEN not set in .env (open .env and paste your token)');
  console.error('  • No Apify credit / plan limit reached');
  console.error('  • The handle is private or has no reels (try another)\n');
  process.exit(1);
});
