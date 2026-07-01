// config.js
// ---------------------------------------------------------------------------
// Central place for: (1) loading secrets from .env, (2) all the tunable
// numbers your team will want to validate (Section 4 of the spec), and
// (3) the Claude model IDs we use.
//
// WHY a single config file: when Angie/Gio want to tweak a threshold (say,
// "100k views is too high, try 50k"), they change ONE number here and the
// whole pipeline updates. No hunting through code.
// ---------------------------------------------------------------------------

import 'dotenv/config'; // reads the .env file into process.env automatically

// --- Secrets (read from environment, never hard-coded) ---------------------
export const APIFY_TOKEN = process.env.APIFY_TOKEN || '';
export const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';

/**
 * Throws a friendly error if a required key is missing, so you get a clear
 * message ("add APIFY_TOKEN to .env") instead of a confusing crash deep in
 * the Apify library.
 */
export function requireKeys(keys) {
  const missing = [];
  if (keys.includes('apify') && !APIFY_TOKEN) missing.push('APIFY_TOKEN');
  if (keys.includes('anthropic') && !ANTHROPIC_API_KEY) missing.push('ANTHROPIC_API_KEY');
  if (missing.length) {
    throw new Error(
      `Missing ${missing.join(' and ')} in your .env file.\n` +
        `Open the ".env" file in this folder and paste your key(s) after the "=".\n` +
        `(.env is git-ignored, so your keys stay private.)`
    );
  }
}

// --- Hard numeric filter thresholds (spec Section 4) -----------------------
// These are the knobs your team validates after Phase 1. Edit freely.
export const THRESHOLDS = {
  // Absolute floor: a reel must clear BOTH of these to be considered at all.
  VIEWS_FLOOR: 100_000, // minimum play count
  ENGAGEMENT_RATE_FLOOR: 5, // minimum engagement rate, as a percent (5 = 5%)

  // Account outlier: the reel must beat its own account's typical performance.
  OUTLIER_VIEWS_MULTIPLE: 5, // views >= 5x the account's median views
  OUTLIER_ENGAGEMENT_MULTIPLE: 2, // eng. rate >= 2x the account's median eng. rate

  // Baseline (the "typical performance" we compare against).
  BASELINE_RECENT_REELS: 30, // compute the median over (up to) this many recent reels
  MIN_REELS_FOR_BASELINE: 10, // need at least this many for a *confident* baseline
};

// --- How many reels to pull per account when scraping ----------------------
// We pull a bit more than BASELINE_RECENT_REELS so the candidate video itself
// (which we exclude from the baseline) doesn't shrink the sample.
export const SCRAPE_REELS_PER_ACCOUNT = 36;

// --- Claude model IDs (from the Anthropic model catalog) -------------------
// Haiku is cheap and fast — used for the bulk per-video / per-account judging.
// Sonnet is the "escalation" model for low-confidence cases (spec Section 5).
export const MODELS = {
  HAIKU: 'claude-haiku-4-5',
  SONNET: 'claude-sonnet-4-6',
};

// Below this confidence from Haiku, we re-ask Sonnet (spec: "escalate ... if
// Haiku's confidence is low").
export const HAIKU_CONFIDENCE_ESCALATION_THRESHOLD = 0.6;

// A reel must score at least this relevant (0..1) to the topic to be kept in
// the results. Below this, Claude judged it off-topic. This is a knob your
// team will likely tune after seeing Phase 1 output.
export const RELEVANCE_KEEP_THRESHOLD = 0.5;

// --- Rough Apify cost estimate, for the "cost meter" -----------------------
// Used only to print a friendly "~$X spent" line. The reel scraper bills per
// 1,000 results; this is the rate used for the estimate and is easy to update
// once you see real invoice numbers in your Apify console.
export const APIFY_COST_PER_1K_REELS = 2.3; // USD per 1,000 reels (spec's high end)
