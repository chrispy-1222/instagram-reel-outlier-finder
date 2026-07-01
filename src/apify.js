// apify.js
// ---------------------------------------------------------------------------
// THE SCRAPER INTERFACE. This is the only file in the project that knows about
// Apify. Everything else just calls fetchAccountReels(handle) and gets back
// clean, normalized reels. If an actor breaks or we switch providers (spec
// Section 12 explicitly asks for this), we change ONLY this file.
// ---------------------------------------------------------------------------

import { ApifyClient } from 'apify-client';
import { APIFY_TOKEN, SCRAPE_REELS_PER_ACCOUNT, requireKeys } from './config.js';
import { normalizeReel } from './normalize.js';

// The Apify actor we use as the workhorse for account reel histories.
const ACTOR_ID = 'apify/instagram-reel-scraper';

let _client = null;
function client() {
  if (!_client) {
    requireKeys(['apify']);
    _client = new ApifyClient({ token: APIFY_TOKEN });
  }
  return _client;
}

/**
 * Scrape one account's recent reels and return them normalized + sorted newest
 * first. Resilient: transcripts and shares are PAID add-ons that some Apify
 * plans don't allow. If a run fails with those toggles on, we automatically
 * retry once with them off so you still get core metrics (and we tell you).
 *
 * @param {string} handle  an Instagram handle (no @) or profile URL
 * @param {object} [opts]
 * @param {number} [opts.limit]             reels to pull (default from config)
 * @param {boolean} [opts.includeTranscript] default true (needed for AI relevance)
 * @param {boolean} [opts.includeShares]     default true (needed for exact engagement)
 * @param {object}  [opts.accountMeta]       extra account info (e.g. bio) to attach
 * @returns {Promise<{handle, reels, rawCount, warnings, runId, datasetId}>}
 */
export async function fetchAccountReels(handle, opts = {}) {
  const limit = opts.limit ?? SCRAPE_REELS_PER_ACCOUNT;
  const includeTranscript = opts.includeTranscript ?? true;
  const includeShares = opts.includeShares ?? true;
  const warnings = [];

  const baseInput = {
    username: [cleanHandle(handle)],
    resultsLimit: limit,
    // IMPORTANT: do NOT skip pinned/trial reels here. We need them in the data
    // so metrics.js can exclude them from the baseline itself (spec Section 4).
  };

  let run;
  try {
    run = await client()
      .actor(ACTOR_ID)
      .call({ ...baseInput, includeTranscript, includeShares });
  } catch (err) {
    // Most likely cause: the paid add-ons aren't available on this Apify plan.
    if (includeTranscript || includeShares) {
      warnings.push(
        'Run with transcript/shares failed — retrying without them. ' +
          '(Your Apify plan may not include these paid add-ons.) ' +
          `Original error: ${err.message}`
      );
      run = await client().actor(ACTOR_ID).call(baseInput);
    } else {
      throw err;
    }
  }

  const { items } = await client().dataset(run.defaultDatasetId).listItems();
  const reels = items
    .map((item) => normalizeReel(item, opts.accountMeta || { handle: cleanHandle(handle) }))
    .sort((a, b) => b.postedAtMs - a.postedAtMs); // newest first

  if (items.length === 0) {
    warnings.push(
      `No reels returned for @${cleanHandle(handle)}. The account may be private, ` +
        'have no reels, or Instagram may be returning thin results right now (try again later).'
    );
  }

  return {
    handle: cleanHandle(handle),
    reels,
    rawCount: items.length,
    warnings,
    runId: run.id,
    datasetId: run.defaultDatasetId,
  };
}

/** Accept "@handle", "handle", or a full profile URL → bare handle. */
function cleanHandle(input) {
  if (!input) return '';
  let h = String(input).trim();
  const urlMatch = h.match(/instagram\.com\/([^/?#]+)/i);
  if (urlMatch) h = urlMatch[1];
  return h.replace(/^@/, '');
}
