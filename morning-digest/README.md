# Morning Digest

A personal morning newspaper built from the newsletters I actually read.
Live at **https://ankitakulkarnigit.github.io/morning-digest/**

![Morning Digest](preview.jpg)

## What it does

- **Reads six newsletters for me.** Every morning a GitHub Action fetches the last week of posts from
  the sources in [`sources.json`](sources.json) (RSS, Substack, Kit pages and a Marketing Brew topic page),
  drops sales emails and duplicate re-sends, and keeps up to five posts per source.
- **Summarizes and tags them with Claude.** Each new post gets a 2-3 sentence summary and one or two
  topic tags. Summaries are cached from the previous day's build, so a post is only summarized once.
- **One page, made personal in the browser.** Filter by topic, hide sources, save posts for later,
  mark them read, and see what's new since your last visit. Your name, picks and progress live only in
  your browser's `localStorage`.
- **A verse to start the day.** A passage from the Bhagavad Gita in Sir Edwin Arnold's public-domain
  translation, *The Song Celestial* (1885), changing daily. Keep the ones you like.
- **Two small daily puzzles.** A mini crossword and a word shuffle. On days with an API key, Claude picks
  the words and writes the clues from that day's stories, and a small Python layout engine fits them into
  a grid. Solve both for a streak.
- **A study trail for DSA and system design.** The Study tab follows the S30 curriculum sheet in order:
  each DSA stop is one S30 repo group (Design-1, Binary Search-1, …) with its LeetCode links and a link
  to the problem's S30 page (members only). S30's videos are never published here: an S30 member can load a
  private links file from the Study or You tab, which stays in their browser and adds Video buttons, and each mock or
  contest is a checkpoint. System design follows the sheet's 36-day plan. The next stop opens only
  after you solve every problem in the current one, plus pass its quiz where it has one; mocks also need
  a self-scored rubric. Lessons live in [`data/study/`](data/study). Progress is kept in your browser
  (the lock is honour-system); the You tab has a code to copy it to another device.

## How it fits together

```
sources.json ──► pipeline/build_web.py ──► data/digest.json ──► index.html + app.js
                  (GitHub Actions, daily)     (static file)         (single-page app)
```

- `pipeline/digest.py` is the same fetcher I run on my Mac; `build_web.py` reuses it and writes JSON.
- `pipeline/puzzle.py` builds the crossword and shuffle (with a stock word list as a fallback).
- `data/gita.json` holds the curated verses, extracted verbatim from the Project Gutenberg text.
- `../.github/workflows/pages.yml` runs the build at 13:00 UTC and on every push, then publishes the site.

Only summaries, titles and links are published, never the full text of anyone's newsletter.

## Adding a newsletter

Use **Sources → Add a newsletter** on the site: it turns a Substack, Kit or RSS link into the right
`sources.json` entry and opens the file on GitHub. Commit it and the site rebuilds in a few minutes.
New sources go into the repo, not just the browser, because the daily build is what fetches feeds and
calls Claude (browsers can't read most feeds directly, and the API key must stay server-side).

## Setup (once)

1. **Settings → Secrets and variables → Actions → New repository secret:** `ANTHROPIC_API_KEY`.
   Without it the digest still builds, with excerpts and a stock puzzle.
2. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
3. **Actions → Publish site → Run workflow** to build the first digest.

## Shipping a change to app.js or app.css

GitHub Pages lets browsers cache files for about 10 minutes, while the data files are always re-fetched.
So when you change `app.js` or `app.css`, bump the `?v=` stamp on them in `index.html`. Otherwise a visitor
can get fresh data with yesterday's code.

## Run it locally

```sh
pip install -r pipeline/requirements.txt
ANTHROPIC_API_KEY=... python3 pipeline/build_web.py      # writes data/digest.json
python3 -m http.server --directory ..                   # open http://localhost:8000/morning-digest/
```
