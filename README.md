# Instagram Reel Outlier Finder

Internal tool for **Button Up Media**. Finds high-performing **outlier** Instagram
Reels from restaurant / food-business accounts, to use as creative inspiration
for client shoots. Full design is in
[`instagram-reel-outlier-finder-spec.md`](instagram-reel-outlier-finder-spec.md).

> **Status: Phase 0 + Phase 1 complete** (the core pipeline as a script).
> The web UI, clients, and caching come in later phases.

---

## What "outlier" means here

A reel is an outlier if it dramatically beat the **rest of its own account**.
We compare every reel against that account's typical performance, so a 600k-view
reel on a small account counts, while a 600k-view reel on a giant account that
*always* gets millions does not. The exact rules live in
[`src/config.js`](src/config.js) and are easy to tweak.

---

## One-time setup

1. **Install dependencies** (already done if you see a `node_modules` folder):
   ```
   npm install
   ```
2. **Add your API keys.** Open the **`.env`** file and paste your keys after the
   `=` signs:
   ```
   APIFY_TOKEN=your-apify-token
   ANTHROPIC_API_KEY=your-anthropic-key
   ```
   `.env` is git-ignored, so your keys stay private. Get them from:
   - Apify: https://console.apify.com/account/integrations
   - Anthropic: https://console.anthropic.com/settings/keys

---

## The three commands

### 1. Self-test — free, no keys needed
Validates the filtering + ranking math on fabricated data. Run this first to see
how the thresholds behave **without spending anything**.
```
npm run selftest
```

### 2. Smoke test (Phase 0) — confirms scraping works
Scrapes one account's recent reels and prints their metrics. Needs `APIFY_TOKEN`.
```
npm run smoke                # uses a default public account
npm run smoke -- nobu        # or pass any handle / profile URL
```

### 3. The pipeline (Phase 1) — ranked outlier results
Give it a list of accounts and a topic; it prints ranked outliers and writes a
CSV to `output/results.csv`. Needs both keys.
```
npm run pipeline -- --query "japanese ramen" --accounts gyukaku,nobu,ramen_nagi --brief "Gyukaku — Japanese BBQ chain, lively group dining"
```
Or read accounts from a file (copy `accounts.example.json` → `accounts.json`):
```
npm run pipeline -- --query "smash burgers" --accounts-file accounts.json
```

**Pipeline options**

| Flag | Meaning | Default |
|---|---|---|
| `--query "..."` | the topic to match (required) | — |
| `--accounts a,b,c` | comma-separated handles | — |
| `--accounts-file f.json` | JSON array of handles | — |
| `--brief "..."` | client context to help the AI judge relevance | none |
| `--limit N` | reels to pull per account | 36 |
| `--min-relevance 0.5` | drop reels the AI scores less relevant than this | 0.5 |
| `--out path.csv` | where to write results | `output/results.csv` |

---

## The knobs your team validates (in `src/config.js`)

| Setting | Meaning | Default |
|---|---|---|
| `VIEWS_FLOOR` | minimum views to be considered | 100,000 |
| `ENGAGEMENT_RATE_FLOOR` | minimum engagement % | 5% |
| `OUTLIER_VIEWS_MULTIPLE` | views vs the account's median | 5× |
| `OUTLIER_ENGAGEMENT_MULTIPLE` | engagement vs the account's median | 2× |
| `BASELINE_RECENT_REELS` | how many recent reels define "typical" | 30 |
| `MIN_REELS_FOR_BASELINE` | reels needed for a confident baseline | 10 |
| `RELEVANCE_KEEP_THRESHOLD` | how relevant a reel must be to keep | 0.5 |

Change a number, re-run, compare. That's the whole point of stopping here.

---

## How the code is organized

```
src/
  config.js     all the tunable numbers + model IDs + secret loading
  apify.js      the ONLY file that talks to Apify (swap actors here if one breaks)
  normalize.js  turns messy Apify data into one clean "reel" shape
  metrics.js    engagement rate, medians, per-account baselines
  filter.js     the hard numeric outlier filter (Section 4 of the spec)
  ai.js         Claude judges topic relevance + account type (Section 5)
  rank.js       blends outlier × reach × relevance into a final order
  pipeline.js   Phase 1: accounts + query → ranked CSV
  smoke-test.js Phase 0: scrape one account, print metrics
  selftest.js   offline logic check (no API, no cost)
```

---

## Known limitations at this phase

- **Account-type classification runs without the profile bio.** The reel scraper
  doesn't return bios; that needs a second Apify actor, planned for Phase 2. For
  now we classify accounts from handle + name + captions, which works well but
  isn't as sharp as it will be with bios.
- **No caching yet** (Phase 2). Every run re-scrapes, so each pipeline run costs
  Apify credit. Keep account lists modest while validating.
- **Transcript and share counts are paid Apify add-ons** and can be missing
  (Instagram hides them sometimes). The pipeline handles missing values
  gracefully — it falls back to a likes+comments engagement rate and flags the
  reel as approximate.
