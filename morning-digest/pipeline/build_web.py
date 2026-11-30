#!/usr/bin/env python3
"""Build data for the Morning Digest web app (morning-digest/data/digest.json).

Runs daily in GitHub Actions. It reuses the fetchers from digest.py (the same code that
runs on the Mac), then for each post in the last `max_age_days` days:
  * writes a short Claude summary and tags it with one or more topics from sources.json,
  * keeps only metadata + summary (never the full article text, which isn't ours to republish),
  * reuses yesterday's summaries (from --previous) so each post is summarized only once.
It also builds the day's mini crossword and letter shuffle from today's stories.

Usage:
  python3 build_web.py --out ../data/digest.json [--previous URL_OR_PATH]
Without ANTHROPIC_API_KEY it still works: excerpts, source-based topics, and a stock puzzle.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import os
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import digest as core  # noqa: E402  (the Mac app's fetchers and Claude helpers)
import puzzle  # noqa: E402

APP_DIR = HERE.parent


def load_previous(where: str | None) -> dict:
    if not where:
        return {}
    try:
        if where.startswith("http"):
            with urllib.request.urlopen(where, timeout=20) as r:
                return json.load(r)
        return json.loads(Path(where).read_text())
    except Exception as ex:  # first run, or the site isn't up yet
        core.log(f"   (no previous digest: {ex})")
        return {}


def summarize_and_tag(client, model, item, topics):
    body = item["text"][:40000]
    schema = {
        "type": "object", "additionalProperties": False, "required": ["summary", "topics"],
        "properties": {
            "summary": {"type": "string"},
            "topics": {"type": "array", "items": {"type": "string", "enum": topics}},
        },
    }
    prompt = (
        "Summarize this piece for a busy reader's morning digest in 2-3 plain sentences. "
        "Never exceed 3 sentences or about 65 words in total, however long the piece is, and "
        "don't chain clauses with semicolons or parentheses to fit more in: pick the one main "
        "point and at most two or three supporting specifics, and leave the rest out. "
        "Use only facts and figures stated in the piece. "
        "Lead with the single most useful takeaway, keep concrete specifics (names, numbers, "
        "the actual advice), and skip filler like 'In this post the author...'. "
        "If it is mostly a list of links or job postings, say what kind of list it is and "
        "call out the most notable entries.\n\n"
        "Then tag it with the 1 or 2 topics from the allowed list that fit it best, best first.\n\n"
        f"Source: {item['source']}\nTitle: {item['title']}\n\n<article>\n{body}\n</article>"
    )
    out = core.ask_json(client, model, prompt, schema, 1500)
    tags = [t for t in out["topics"] if t in topics][:2]
    return out["summary"].strip(), tags


def puzzle_words(client, model, items):
    listing = "\n".join(f"{i}. {it['title']} — {it['summary']}" for i, it in enumerate(items[:30]))
    schema = {
        "type": "object", "additionalProperties": False, "required": ["words"],
        "properties": {"words": {"type": "array", "items": {
            "type": "object", "additionalProperties": False, "required": ["word", "clue"],
            "properties": {"word": {"type": "string"}, "clue": {"type": "string"}}}}},
    }
    prompt = (
        "Make word-puzzle material from today's digest. Pick 18 different single English words, "
        "4 to 9 letters, letters A-Z only (no spaces, hyphens or abbreviations), that are central "
        "to these stories. Prefer common words over names. For each, write a crossword-style clue "
        "of at most 10 words that hints at how the word figures in today's news; never use the "
        "word itself or an obvious form of it in the clue.\n\n" + listing
    )
    data = core.ask_json(client, model, prompt, schema, 2500)
    return [(w["word"], w["clue"]) for w in data["words"]]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(APP_DIR / "data" / "digest.json"))
    ap.add_argument("--previous", help="URL or path of the last published digest.json")
    args = ap.parse_args()
    core.load_env()

    cfg = json.loads((APP_DIR / "sources.json").read_text())
    settings, topics = cfg.get("settings", {}), cfg["topics"]
    model = os.environ.get("DIGEST_MODEL") or settings.get("model", "claude-opus-5-5")
    cutoff = datetime.now(timezone.utc) - timedelta(days=settings.get("max_age_days", 7))
    per_source = settings.get("max_items_per_source", 5)
    prev = load_previous(args.previous)
    cache = {it["id"]: it for it in prev.get("items", []) if it.get("ai")}

    items, src_out, hashes = [], [], set()
    for src in cfg["sources"]:
        core.log(f"→ {src['name']}")
        entry = {"name": src["name"], "home": src.get("home") or src["url"], "topic": src.get("topic"), "count": 0}
        try:
            got = core.ADAPTERS[src["type"]](src, lambda url: True)
        except Exception as ex:
            entry["error"] = "couldn't fetch today"
            core.log(f"   ! {ex}")
            src_out.append(entry)
            continue
        got = [it for it in got if it["published"] and core.parse_date(it["published"]) >= cutoff]
        got = [it for it in got if not core.is_promo(it, settings.get("skip_keywords", []))]
        got.sort(key=lambda it: it["published"], reverse=True)
        unique = []
        for it in got:
            h = core.body_hash(it)
            if h and h in hashes:
                continue
            if h:
                hashes.add(h)
            unique.append(it)
        got = unique[:per_source]
        for it in got:
            it["default_topic"] = src.get("topic") if src.get("topic") in topics else None
        entry["count"] = len(got)
        src_out.append(entry)
        items.extend(got)
        core.log(f"   {len(got)} posts")

    client = core.claude_client()
    todo = []
    for it in items:
        old = cache.get(it["id"])
        if old:
            it["summary"], it["topics"], it["ai"] = old["summary"], old["topics"], True
        else:
            todo.append(it)
    if client and todo:
        core.log(f"Summarizing {len(todo)} new posts with {model} ({len(items) - len(todo)} reused)…")

        def work(it):
            return summarize_and_tag(client, model, it, topics)

        with cf.ThreadPoolExecutor(max_workers=4) as pool:
            futs = {pool.submit(work, it): it for it in todo}
            for f in cf.as_completed(futs):
                it = futs[f]
                try:
                    it["summary"], it["topics"] = f.result()
                    it["ai"] = True
                except Exception as ex:
                    core.log(f"   ! summary failed for {it['title']}: {ex}")
    for it in items:
        if not it.get("summary"):
            it["summary"], it["ai"] = core.preview(it), False
        if not it.get("topics"):
            it["topics"] = [it["default_topic"]] if it.get("default_topic") else []

    items.sort(key=lambda it: it["published"], reverse=True)
    now = datetime.now(timezone.utc)
    seed = int(now.strftime("%Y%m%d"))
    words = []
    if client and items:
        try:
            words = puzzle_words(client, model, items)
        except Exception as ex:
            core.log(f"   ! puzzle words failed: {ex}")
    from_news = len(puzzle.clean_words(words)) >= 8
    if not from_news:
        words = puzzle.fallback_words(seed)
    crossword, used = puzzle.build_crossword(words, seed)
    if crossword is None or len(crossword["entries"]) < 5:
        words, from_news = puzzle.fallback_words(seed), False
        crossword, used = puzzle.build_crossword(words, seed)

    keep = ("id", "source", "title", "url", "published", "author", "minutes", "summary", "topics", "ai")
    data = {
        "generated_at": now.isoformat(timespec="seconds"),
        "model": model if any(it.get("ai") for it in items) else None,
        "topics": topics,
        "sources": src_out,
        "items": [{k: it.get(k) for k in keep} for it in items],
        "games": {
            "date": now.strftime("%Y-%m-%d"),
            "from_news": from_news,
            "crossword": crossword,
            "shuffle": puzzle.scramble_set(words, set(used), seed),
        },
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data, indent=1, ensure_ascii=False))
    core.log(f"Wrote {out}: {len(items)} posts, crossword of {len(crossword['entries'])} words")


if __name__ == "__main__":
    main()
