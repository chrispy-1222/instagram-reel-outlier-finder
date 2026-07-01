// ai.js
// ---------------------------------------------------------------------------
// The AI FILTER (spec Section 5). Two judgments, both made by Claude:
//
//   5a. scoreRelevance  — per VIDEO: does this reel genuinely match the topic
//                         for this client? (reads profile + caption + transcript,
//                         NOT hashtags). Returns a 0..1 score + one-line reason.
//
//   5b. classifyAccount — per ACCOUNT: is this a restaurant / owner / food
//                         business (KEEP) or a reviewer / influencer / critic
//                         (DROP)? Cache this once per account.
//
// Cost control (spec): we use cheap Haiku by default and only "escalate" to
// Sonnet when Haiku is unsure. We use Claude's "structured outputs" so the
// model hands back clean JSON we can trust, instead of prose we'd have to parse.
// ---------------------------------------------------------------------------

import Anthropic from '@anthropic-ai/sdk';
import {
  ANTHROPIC_API_KEY,
  MODELS,
  HAIKU_CONFIDENCE_ESCALATION_THRESHOLD,
  requireKeys,
} from './config.js';

let _client = null;
/** Lazily create one shared Anthropic client (after we've checked the key). */
function client() {
  if (!_client) {
    requireKeys(['anthropic']);
    _client = new Anthropic({ apiKey: ANTHROPIC_API_KEY });
  }
  return _client;
}

/**
 * Core helper: ask a model to answer in a fixed JSON shape.
 * Returns the parsed object, or null if something went wrong.
 */
async function askJson({ model, system, user, schema, maxTokens = 512 }) {
  const resp = await client().messages.create({
    model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: user }],
    // Structured outputs: the model is constrained to emit JSON matching this
    // schema. (No `effort`/`thinking` here — Haiku doesn't take `effort`, and
    // these are simple classification calls.)
    output_config: { format: { type: 'json_schema', schema } },
  });

  const textBlock = resp.content.find((b) => b.type === 'text');
  if (!textBlock) return null;
  try {
    return JSON.parse(textBlock.text);
  } catch {
    return null;
  }
}

/**
 * Run a judgment on Haiku first; if Haiku's confidence is low, re-run on Sonnet
 * and keep the Sonnet answer (spec: "escalate ... only if Haiku's confidence is
 * low"). Returns the answer plus which model produced it (handy for debugging).
 */
async function judgeWithEscalation({ system, user, schema }) {
  const haiku = await askJson({ model: MODELS.HAIKU, system, user, schema });

  if (haiku && (haiku.confidence ?? 0) >= HAIKU_CONFIDENCE_ESCALATION_THRESHOLD) {
    return { ...haiku, modelUsed: 'haiku' };
  }

  // Low confidence (or Haiku failed to answer) → ask the stronger model.
  const sonnet = await askJson({ model: MODELS.SONNET, system, user, schema });
  if (sonnet) return { ...sonnet, modelUsed: 'sonnet' };

  // Both failed — return whatever Haiku gave (or a safe default).
  return haiku ? { ...haiku, modelUsed: 'haiku' } : null;
}

// ===========================================================================
// 5a. TOPIC RELEVANCE (per video)
// ===========================================================================

const RELEVANCE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['relevanceScore', 'reason', 'confidence'],
  properties: {
    relevanceScore: {
      type: 'number',
      description: 'How well this reel matches the topic for this client, from 0.0 (no match) to 1.0 (perfect match).',
    },
    reason: {
      type: 'string',
      description: 'One short sentence explaining the match, written for a video team ("why it matched").',
    },
    confidence: {
      type: 'number',
      description: 'Your confidence in this judgment, 0.0 to 1.0.',
    },
  },
};

const RELEVANCE_SYSTEM = `You help a restaurant-marketing video team find Instagram Reels that are creative inspiration for a specific client's shoot.

Judge whether a reel genuinely matches the search topic FOR THIS CLIENT. Read the WHOLE picture — the account name/bio, the caption, and the transcript of what's said/shown in the video. Judge by actual content, NOT by hashtags. A great on-topic reel with a one-word joke caption should still score high if the video itself is on-topic.

Score 0.0–1.0 where 1.0 means "clearly the same dish/cuisine/concept the team is searching for and a strong creative reference for this client." Be honest and a little strict: a reel that's only loosely food-adjacent should score low.`;

/**
 * @param {object} args
 * @param {string} args.query   e.g. "japanese ramen"
 * @param {string} args.brief   the client's brief (cuisine, vibe) — may be ''
 * @param {object} args.reel    normalized reel (uses accountName, handle, bio, caption, transcript)
 */
export async function scoreRelevance({ query, brief, reel }) {
  const user = [
    `SEARCH TOPIC: ${query}`,
    `CLIENT BRIEF: ${brief || '(none provided)'}`,
    '',
    'THE REEL:',
    `- Account: ${reel.accountName || ''} (@${reel.accountHandle || ''})`,
    `- Account bio: ${reel.bio || '(unknown)'}`,
    `- Caption: ${reel.caption || '(no caption)'}`,
    `- Transcript: ${reel.transcript || '(no transcript available)'}`,
  ].join('\n');

  const result = await judgeWithEscalation({ system: RELEVANCE_SYSTEM, user, schema: RELEVANCE_SCHEMA });
  if (!result) return { relevanceScore: 0, reason: 'AI judgment unavailable', confidence: 0, modelUsed: 'none' };
  return result;
}

// ===========================================================================
// 5b. ACCOUNT TYPE (per account — cache this!)
// ===========================================================================

export const ACCOUNT_TYPES = {
  KEEP: ['restaurant', 'restaurant_owner', 'food_business'],
  DROP: ['reviewer_influencer', 'critic', 'other'],
};

const ACCOUNT_TYPE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['accountType', 'reason', 'confidence'],
  properties: {
    accountType: {
      type: 'string',
      enum: [...ACCOUNT_TYPES.KEEP, ...ACCOUNT_TYPES.DROP],
      description:
        'restaurant = a specific eatery; restaurant_owner = the chef/owner posting about their place; food_business = a food brand/product; reviewer_influencer = someone who reviews/visits many places; critic = a food critic; other = anything else.',
    },
    reason: { type: 'string', description: 'One short sentence explaining the classification.' },
    confidence: { type: 'number', description: 'Your confidence, 0.0 to 1.0.' },
  },
};

const ACCOUNT_TYPE_SYSTEM = `You classify Instagram food accounts for a restaurant-marketing agency.

The agency wants creative inspiration from accounts that ARE restaurants / food businesses (or the owners/chefs behind them). It does NOT want food reviewers, influencers, critics, or general "foodie" aggregator accounts who simply visit and feature other people's restaurants.

Decide which the account is, based on its handle, bio, and a sample of its captions. When an account both owns a venue and reviews others, lean on who they primarily are. Be decisive but set a lower confidence when it's genuinely ambiguous.`;

/**
 * @param {object} account  { handle, name, bio, sampleCaptions: string[] }
 * @returns {{ accountType, keep, reason, confidence, modelUsed }}
 */
export async function classifyAccount(account) {
  const user = [
    `Handle: @${account.handle || ''}`,
    `Name: ${account.name || ''}`,
    `Bio: ${account.bio || '(unknown)'}`,
    '',
    'Sample captions from recent posts:',
    ...(account.sampleCaptions || []).slice(0, 8).map((c, i) => `${i + 1}. ${c || '(empty)'}`),
  ].join('\n');

  const result = await judgeWithEscalation({ system: ACCOUNT_TYPE_SYSTEM, user, schema: ACCOUNT_TYPE_SCHEMA });
  if (!result) {
    return { accountType: 'other', keep: false, reason: 'AI judgment unavailable', confidence: 0, modelUsed: 'none' };
  }
  // Derive keep/drop from the label ourselves so the decision is consistent.
  const keep = ACCOUNT_TYPES.KEEP.includes(result.accountType);
  return { ...result, keep };
}
