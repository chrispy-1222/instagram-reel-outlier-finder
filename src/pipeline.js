// pipeline.js  — PHASE 1
// ---------------------------------------------------------------------------
// The core pipeline as a script. Given a LIST OF ACCOUNTS + a QUERY, it runs
// the full spec pipeline and prints ranked OUTLIER reels to the terminal and
// writes them to a CSV your team can open in Sheets/Excel.
//
// Pipeline (spec Section 2):
//   1. SCRAPE   each account's recent reels (apify.js)
//   2. CLASSIFY the account type once — drop reviewers/influencers (ai.js 5b)
//   3. BASELINE compute each kept account's median views + engagement (metrics.js)
//   4. FILTER   keep only reels that clear the numeric thresholds (filter.js)
//   5. RELEVANCE ask Claude if each survivor matches the topic (ai.js 5a)
//   6. RANK     sort by outlier × reach × relevance (rank.js) → terminal + CSV
//
// Run it, e.g.:
//   npm run pipeline -- --query "japanese ramen" \
//       --accounts gyukaku,nobu,ramen_nagi \
//       --brief "Gyukaku — Japanese BBQ chain, lively group dining"
//
//   npm run pipeline -- --query "smash burgers" --accounts-file accounts.json
// ---------------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';

import { fetchAccountReels } from './apify.js';
import { computeBaseline } from './metrics.js';
import { passesHardFilter } from './filter.js';
import { classifyAccount, scoreRelevance } from './ai.js';
import { rankResults } from './rank.js';
import { APIFY_COST_PER_1K_REELS, RELEVANCE_KEEP_THRESHOLD, requireKeys } from './config.js';

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (!args.query) return usageError('Missing --query (e.g. --query "japanese ramen")');
  const accounts = loadAccounts(args);
  if (accounts.length === 0) return usageError('No accounts. Use --accounts a,b,c or --accounts-file accounts.json');

  // Fail early with a clear message if either key is missing.
  requireKeys(['apify', 'anthropic']);

  const minRelevance = args.minRelevance ?? RELEVANCE_KEEP_THRESHOLD;

  console.log('\n=== PHASE 1 — Outlier Finder pipeline ===');
  console.log(`Query:   "${args.query}"`);
  console.log(`Brief:   ${args.brief || '(none)'}`);
  console.log(`Accounts: ${accounts.join(', ')}`);
  console.log(`Keeping reels with relevance ≥ ${minRelevance}\n`);

  const results = [];
  let totalReelsScraped = 0;
  const droppedAccounts = [];

  for (let i = 0; i < accounts.length; i++) {
    const handle = accounts[i];
    console.log(`[${i + 1}/${accounts.length}] @${handle} — scraping…`);

    let scrape;
    try {
      scrape = await fetchAccountReels(handle, { limit: args.limit });
    } catch (err) {
      console.log(`    ✗ scrape failed: ${err.message}`);
      continue;
    }
    totalReelsScraped += scrape.rawCount;
    scrape.warnings.forEach((w) => console.log(`    ⚠ ${w}`));
    if (scrape.reels.length === 0) continue;

    // --- 5b: classify the account ONCE (skip the whole account if it's a reviewer) ---
    const acct = scrape.reels[0];
    const cls = await classifyAccount({
      handle: acct.accountHandle,
      name: acct.accountName,
      bio: acct.bio, // empty in Phase 1 — bio comes from the profile scraper in Phase 2
      sampleCaptions: scrape.reels.map((r) => r.caption).filter(Boolean),
    });
    console.log(`    account type: ${cls.accountType} → ${cls.keep ? 'KEEP' : 'DROP'} (${cls.reason})`);
    if (!cls.keep) {
      droppedAccounts.push({ handle, type: cls.accountType, reason: cls.reason });
      continue;
    }

    // --- 3 + 4: baseline + hard numeric filter on every reel ---
    const survivors = [];
    for (const reel of scrape.reels) {
      const baseline = computeBaseline(scrape.reels, reel.id);
      const verdict = passesHardFilter(reel, baseline);
      if (verdict.pass) survivors.push({ reel, baseline, verdict });
    }
    console.log(`    ${survivors.length} reel(s) cleared the numeric outlier filter`);

    // --- 5a: topic relevance on the survivors only (the expensive step) ---
    for (const s of survivors) {
      const rel = await scoreRelevance({ query: args.query, brief: args.brief, reel: s.reel });
      if ((rel.relevanceScore ?? 0) < minRelevance) continue; // off-topic → drop

      results.push({
        accountHandle: s.reel.accountHandle,
        accountName: s.reel.accountName,
        accountType: cls.accountType,
        views: s.reel.views,
        engagementRate: s.reel.engagementRate,
        engagementApprox: s.reel.engagementApprox,
        outlierViewsMultiple: s.verdict.outlierViewsMultiple,
        outlierEngagementMultiple: s.verdict.outlierEngagementMultiple,
        baselineMedianViews: s.baseline.medianViews,
        baselineConfidence: s.baseline.confidence,
        relevanceScore: rel.relevanceScore,
        whyMatched: rel.reason,
        aiModel: rel.modelUsed,
        url: s.reel.url,
        caption: s.reel.caption,
        transcriptPresent: Boolean(s.reel.transcript),
      });
    }
  }

  // --- 6: rank + output ---
  const ranked = rankResults(results);
  printResults(ranked, { droppedAccounts });

  const outPath = args.out || path.join('output', 'results.csv');
  writeCsv(ranked, outPath);

  const est = (totalReelsScraped / 1000) * APIFY_COST_PER_1K_REELS;
  console.log(`\nScraped ${totalReelsScraped} reels across ${accounts.length} account(s) · est. ~$${est.toFixed(3)} (reel scraping only)`);
  console.log(`Saved ${ranked.length} ranked result(s) → ${outPath}\n`);
}

// ===========================================================================
// Output helpers
// ===========================================================================

function printResults(ranked, { droppedAccounts }) {
  console.log('\n=== RANKED OUTLIER REELS ===');
  if (ranked.length === 0) {
    console.log('No reels matched. Try a broader query, more accounts, or lower thresholds in config.js.\n');
  }
  ranked.forEach((r, i) => {
    console.log(`\n#${i + 1}  @${r.accountHandle}  [${r.accountType}]`);
    console.log(`   ${fmt(r.views)} views · ${r.engagementRate.toFixed(1)}% eng${r.engagementApprox ? ' (approx)' : ''} · ${r.outlierViewsMultiple.toFixed(1)}× this account's median`);
    console.log(`   relevance ${(r.relevanceScore ?? 0).toFixed(2)} — ${r.whyMatched}`);
    if (r.baselineConfidence === 'low') console.log('   (baseline confidence: low — few reels to compare against)');
    console.log(`   ${r.url}`);
  });

  if (droppedAccounts.length) {
    console.log('\nDropped accounts (not restaurants/food businesses):');
    droppedAccounts.forEach((d) => console.log(`   @${d.handle} — ${d.type}: ${d.reason}`));
  }
}

function writeCsv(ranked, outPath) {
  const cols = [
    'rank', 'accountHandle', 'accountName', 'accountType', 'views', 'engagementRate',
    'engagementApprox', 'outlierViewsMultiple', 'outlierEngagementMultiple',
    'baselineMedianViews', 'baselineConfidence', 'relevanceScore', 'whyMatched',
    'aiModel', 'transcriptPresent', 'url', 'caption',
  ];
  const lines = [cols.join(',')];
  ranked.forEach((r, i) => {
    lines.push([
      i + 1, r.accountHandle, r.accountName, r.accountType, r.views,
      r.engagementRate.toFixed(2), r.engagementApprox, r.outlierViewsMultiple.toFixed(2),
      r.outlierEngagementMultiple.toFixed(2), r.baselineMedianViews, r.baselineConfidence,
      (r.relevanceScore ?? 0).toFixed(3), r.whyMatched, r.aiModel, r.transcriptPresent,
      r.url, r.caption,
    ].map(csvCell).join(','));
  });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
}

/** Quote a CSV cell if it contains comma/quote/newline; escape inner quotes. */
function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function fmt(n) {
  return Number(n || 0).toLocaleString('en-US');
}

// ===========================================================================
// Input helpers
// ===========================================================================

function parseArgs(argv) {
  const out = { query: '', brief: '', accounts: '', accountsFile: '', limit: undefined, out: '', minRelevance: undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--query') out.query = next();
    else if (a === '--brief') out.brief = next();
    else if (a === '--accounts') out.accounts = next();
    else if (a === '--accounts-file') out.accountsFile = next();
    else if (a === '--limit') out.limit = parseInt(next(), 10);
    else if (a === '--out') out.out = next();
    else if (a === '--min-relevance') out.minRelevance = parseFloat(next());
  }
  return out;
}

/** Accounts can come from --accounts (comma list) or --accounts-file (JSON). */
function loadAccounts(args) {
  if (args.accounts) {
    return args.accounts.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (args.accountsFile) {
    const raw = JSON.parse(fs.readFileSync(args.accountsFile, 'utf8'));
    // Accept either ["handle", ...] or [{ "handle": "..." }, ...]
    return raw.map((x) => (typeof x === 'string' ? x : x.handle)).filter(Boolean);
  }
  return [];
}

function usageError(msg) {
  console.error(`\n❌ ${msg}\n`);
  console.error('Usage:');
  console.error('  npm run pipeline -- --query "japanese ramen" --accounts gyukaku,nobu --brief "..."');
  console.error('  npm run pipeline -- --query "smash burgers" --accounts-file accounts.json');
  console.error('\nOptions: --limit N (reels/account) · --min-relevance 0.5 · --out output/results.csv\n');
  process.exit(1);
}

main().catch((err) => {
  console.error('\n❌ Pipeline failed:\n');
  console.error(err.message || err);
  process.exit(1);
});
