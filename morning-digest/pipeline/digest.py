#!/usr/bin/env python3
"""Morning Digest: fetch new posts from your sources, summarize them with Claude,
group them by topic, and render one clean page to read over coffee.

Usage:
  python3 digest.py            # build today's digest, open it in your browser
  python3 digest.py --no-open  # build without opening
  python3 digest.py --dry-run  # build but don't mark anything as seen
  python3 digest.py --reset    # forget everything seen (next run starts over)
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import email.utils
import hashlib
import html
import json
import os
import re
import sys
import threading
import urllib.parse
import urllib.request
import webbrowser
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STATE_FILE = ROOT / "state" / "seen.json"
OUT_DIR = ROOT / "output"
TEMPLATE = ROOT / "template.html"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/130.0 Safari/537.36")
NS = {"content": "http://purl.org/rss/1.0/modules/content/",
      "dc": "http://purl.org/dc/elements/1.1/"}


# ---------------------------------------------------------------- helpers

def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def load_env() -> None:
    """Read KEY=value lines from .env next to this script (if present)."""
    env = ROOT / ".env"
    if not env.exists():
        return
    for line in env.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def fetch(url: str, timeout: int = 25) -> str:
    req = urllib.request.Request(url, headers={
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    })
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode(r.headers.get_content_charset() or "utf-8", "replace")


def canonical(url: str) -> str:
    p = urllib.parse.urlsplit(url)
    return urllib.parse.urlunsplit((p.scheme, p.netloc.lower(), p.path.rstrip("/"), "", ""))


class _Text(HTMLParser):
    SKIP = {"script", "style", "noscript", "svg", "head", "button", "form"}
    BLOCK = {"p", "div", "br", "li", "h1", "h2", "h3", "h4", "tr", "section", "blockquote"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self.skip += 1
        elif tag in self.BLOCK:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skip:
            self.skip -= 1

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def html_to_text(s: str) -> str:
    p = _Text()
    p.feed(s or "")
    text = "".join(p.parts)
    text = re.sub(r"[\u200b\u200e\ufeff]", "", text)  # zero-width characters from email HTML
    text = re.sub(r"[ \t\u00a0]+", " ", text)
    return re.sub(r"\n\s*\n+", "\n\n", text).strip()


def parse_date(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        pass
    try:
        return email.utils.parsedate_to_datetime(s)
    except (TypeError, ValueError):
        return None


def json_after(text: str, key: str):
    """Decode the JSON value that follows `"key":` in a page's embedded data."""
    i = text.find(f'"{key}":')
    if i < 0:
        return None
    try:
        return json.JSONDecoder().raw_decode(text, i + len(key) + 3)[0]
    except ValueError:
        return None


def make_item(source, title, url, published, text, author=None, minutes=None, teaser=""):
    return {
        "id": canonical(url), "source": source["name"], "title": html.unescape(title or "").strip(),
        "url": url, "published": published.isoformat() if published else None,
        "author": author, "minutes": minutes, "text": text or "",
        "teaser": teaser or "",  # publisher's own one-liner; shown when there is no AI summary
    }


# ---------------------------------------------------------------- source adapters

def fetch_rss(source, is_new):
    root = ET.fromstring(fetch(source["url"]).encode("utf-8"))
    items = []
    for it in root.iter("item"):
        url = (it.findtext("link") or "").strip()
        if not url or not is_new(url):
            continue
        body = it.findtext("content:encoded", namespaces=NS) or it.findtext("description") or ""
        text = html_to_text(body)
        items.append(make_item(
            source, it.findtext("title"), url, parse_date(it.findtext("pubDate")), text,
            author=it.findtext("dc:creator", namespaces=NS),
            minutes=max(1, round(len(text.split()) / 230)) if text else None,
            teaser=html_to_text(it.findtext("description") or "")))
    return items


def fetch_kit(source, is_new):
    base = source["url"].rstrip("/")
    posts = json_after(fetch(base + "/"), "recentPosts") or []
    items = []
    for p in posts:
        if p.get("status") != "published" or not p.get("slug"):
            continue
        url = p.get("url") or f"{base}/{p.get('path') or 'posts/' + p['slug']}"
        if not is_new(url):
            continue
        text = html_to_text(p.get("introContent") or "")
        try:  # full post body lives in the post page's embedded data
            page = fetch(url)
            at = page.find('"post":')  # "content" is a sibling that follows the "post" object
            content = json_after(page[at:], "content") if at >= 0 else None
            text = html_to_text(content if isinstance(content, str) else "") or text
        except Exception as e:  # keep the intro if the post page fails
            log(f"   ! {url}: {e}")
        items.append(make_item(source, p.get("title"), url, parse_date(p.get("publishedAt")),
                               text, minutes=p.get("readingTime"), teaser=p.get("metaDescription") or ""))
    return items


MB_BOILERPLATE = re.compile(
    r"©|All Rights Reserved|By subscribing|Marketing Brew informs marketing pros|"
    r"[^.]{0,60} is an? (?:senior )?(?:reporter|editor) (?:for|at) Marketing Brew")


def fetch_marketingbrew_topic(source, is_new):
    page = fetch(source["url"])
    origin = "https://www.marketingbrew.com"
    slugs = []
    for s in re.findall(r'href="(?:https://www\.marketingbrew\.com)?(/stories/[a-z0-9-]+)(?:[?"#])', page):
        if "-" in s and s not in slugs:   # skips section links like /stories/news
            slugs.append(s)
    slugs = slugs[:12]
    # The site-wide feed carries full text for recent stories; use it when it covers one.
    feed = {}
    try:
        root = ET.fromstring(fetch(origin + "/feed").encode("utf-8"))
        for it in root.iter("item"):
            feed[canonical(it.findtext("guid") or it.findtext("link") or "")] = it
    except Exception as e:
        log(f"   ! feed: {e}")
    items = []
    for path in slugs:
        url = origin + path
        if not is_new(url):
            continue
        it = feed.get(canonical(url))
        if it is not None:
            text = html_to_text(it.findtext("content:encoded", namespaces=NS) or "")
            items.append(make_item(source, it.findtext("title"), url, parse_date(it.findtext("pubDate")),
                                   text, author=it.findtext("dc:creator", namespaces=NS),
                                   minutes=max(1, round(len(text.split()) / 230)),
                                   teaser=html_to_text(it.findtext("description") or "")))
            continue
        try:
            doc = fetch(url)
        except Exception as e:
            log(f"   ! {url}: {e}")
            continue
        meta = lambda prop: (re.search(rf'<meta[^>]+(?:property|name)="{prop}"[^>]+content="([^"]*)"', doc) or [None, None])[1]
        desc = html.unescape(meta("description") or "")
        # The story body streams in outside <article>, so drop the page furniture instead.
        body = re.sub(r"<(script|aside|nav|footer|style)\b.*?</\1>", " ", doc, flags=re.S)
        body = re.sub(r'<section id="(?:newsletter-cta|read-next-section)".*?</section>', " ", body, flags=re.S)
        paras = (html_to_text(x) for x in re.findall(r"<p(?:\s[^>]*)?>(.*?)</p>", body, re.S))
        text = "\n\n".join(t for t in paras if len(t) > 60 and t != desc and not MB_BOILERPLATE.match(t))
        items.append(make_item(source, meta("og:title"), url, parse_date(meta("article:published_time")),
                               text or desc, author=meta("author"), teaser=desc,
                               minutes=max(1, round(len(text.split()) / 230)) if text else None))
    return items


ADAPTERS = {"rss": fetch_rss, "kit": fetch_kit, "marketingbrew_topic": fetch_marketingbrew_topic}


# ---------------------------------------------------------------- Claude

def claude_client():
    try:
        import anthropic
    except ImportError:
        log("   ! The anthropic package isn't installed; using excerpts instead of AI summaries.")
        return None
    if not (os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN")):
        log("   ! No ANTHROPIC_API_KEY found (.env or environment); using excerpts instead of AI summaries.")
        return None
    return anthropic.Anthropic()


def ask_json(client, model, prompt, schema, max_tokens=4000):
    resp = client.messages.create(
        model=model, max_tokens=max_tokens,
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": schema}},
        messages=[{"role": "user", "content": prompt}],
    )
    if resp.stop_reason == "refusal":
        raise RuntimeError("model declined")
    return json.loads(next(b.text for b in resp.content if b.type == "text"))


SUMMARY_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["summary"],
    "properties": {"summary": {"type": "string"}},
}


def summarize(client, model, item):
    body = item["text"][:40000]  # long newsletters get trimmed; the lede carries the point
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
        f"Source: {item['source']}\nTitle: {item['title']}\n\n<article>\n{body}\n</article>"
    )
    return ask_json(client, model, prompt, SUMMARY_SCHEMA, 1500)["summary"].strip()


def group_topics(client, model, items):
    listing = "\n".join(f"{i}. [{it['source']}] {it['title']} — {it['summary']}" for i, it in enumerate(items))
    schema = {
        "type": "object", "additionalProperties": False, "required": ["topics"],
        "properties": {"topics": {"type": "array", "items": {
            "type": "object", "additionalProperties": False, "required": ["name", "blurb", "items"],
            "properties": {
                "name": {"type": "string"},
                "blurb": {"type": "string"},
                "items": {"type": "array", "items": {"type": "integer"}},
            }}}},
    }
    prompt = (
        "Group these digest entries into 3-6 topic sections for a morning newsletter. "
        "Topics should be about subject matter (e.g. 'AI & Ad Tech', 'Careers & Job Search', "
        "'System Design', 'Health'), not about which publication it came from. Name each topic "
        "in 2-4 words, give a one-sentence blurb of what's in it today, and list entry numbers. "
        "Every entry must appear in exactly one topic. Order topics from most to least substantial.\n\n"
        + listing
    )
    data = ask_json(client, model, prompt, schema, 3000)
    seen, topics = set(), []
    for t in data["topics"]:
        idx = [i for i in t["items"] if 0 <= i < len(items) and i not in seen]
        seen.update(idx)
        if idx:
            topics.append({"name": t["name"], "blurb": t["blurb"], "items": [items[i] for i in idx]})
    leftovers = [it for i, it in enumerate(items) if i not in seen]
    if leftovers:
        topics.append({"name": "Also new", "blurb": "", "items": leftovers})
    return topics


def preview(item) -> str:
    """No-AI summary: the publisher's teaser, else the opening sentences minus greetings."""
    text = re.sub(r"^\s*(?:(?:Hi|Hey|Hello) [^\n]{0,30},\s*|Yudi here,\s*)+", "", item["text"])
    return item["teaser"].strip() or excerpt(text) or "(No preview available.)"


def body_hash(item):
    """Fingerprint of a full body (None for short ones, which may be stubs)."""
    t = re.sub(r"\W+", "", item["text"]).lower()
    return hashlib.sha1(t.encode()).hexdigest() if len(t) > 1500 else None


def is_promo(item, keywords) -> bool:
    """True if the title or the publisher's teaser contains a sales phrase. The body is left out
    on purpose: real articles often open with a one-line sale plug."""
    head = f'{item["title"]} \n {item["teaser"]}'.lower()
    return any(k.lower() in head for k in keywords if k.strip())


def excerpt(text: str, n: int = 3) -> str:
    sentences = re.split(r"(?<=[.!?])\s+", re.sub(r"\s+", " ", text).strip())
    out = " ".join(sentences[:n])
    return out[:420].rsplit(" ", 1)[0] + "…" if len(out) > 420 else out


# ---------------------------------------------------------------- state + render

def load_state():
    if STATE_FILE.exists():
        return json.loads(STATE_FILE.read_text())
    return {"seen": {}, "last_run": None}


def save_state(state):
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=1, sort_keys=True))
    tmp.replace(STATE_FILE)


def fmt_when(iso):
    if not iso:
        return ""
    d = datetime.fromisoformat(iso).astimezone()
    return d.strftime("%b %-d")


def render(topics, stats, now):
    e = html.escape
    toc, sections = [], []
    for n, t in enumerate(topics, 1):
        anchor = f"t{n}"
        toc.append(f'<li><a href="#{anchor}">{e(t["name"])}</a><span>{len(t["items"])}</span></li>')
        entries = []
        for it in t["items"]:
            meta = [e(it["source"])]
            if it.get("published"):
                meta.append(fmt_when(it["published"]))
            if it.get("minutes"):
                meta.append(f'{it["minutes"]} min read')
            entries.append(
                '<article class="entry">'
                f'<p class="meta">{" · ".join(meta)}</p>'
                f'<h3><a href="{e(it["url"])}">{e(it["title"])}</a></h3>'
                f'<p class="summary">{e(it["summary"])}</p>'
                '</article>')
        blurb = f'<p class="blurb">{e(t["blurb"])}</p>' if t.get("blurb") else ""
        sections.append(
            f'<section class="topic" id="{anchor}"><header><span class="num">{n:02d}</span>'
            f'<h2>{e(t["name"])}</h2></header>{blurb}{"".join(entries)}</section>')
    total = sum(len(t["items"]) for t in topics)
    if total:
        lede = (f'{total} new {"piece" if total == 1 else "pieces"} from '
                f'{stats["sources_with_new"]} of your {stats["sources"]} sources.')
    else:
        lede = "Nothing new since your last digest. Enjoy the quiet coffee."
    errors = "".join(f"<li>{e(x)}</li>" for x in stats["errors"])
    tpl = TEMPLATE.read_text()
    return (tpl.replace("{{date}}", now.strftime("%A, %B %-d, %Y"))
               .replace("{{issue_date}}", now.strftime("%Y-%m-%d"))
               .replace("{{lede}}", e(lede))
               .replace("{{toc}}", f'<ol class="toc">{"".join(toc)}</ol>' if toc else "")
               .replace("{{sections}}", "".join(sections))
               .replace("{{errors}}", f'<ul class="errors">{errors}</ul>' if errors else "")
               .replace("{{note}}", e(stats["note"])))


# ---------------------------------------------------------------- main

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-open", action="store_true")
    ap.add_argument("--dry-run", action="store_true", help="don't mark items as seen")
    ap.add_argument("--reset", action="store_true", help="forget seen items")
    args = ap.parse_args()
    load_env()

    cfg = json.loads((ROOT / "sources.json").read_text())
    settings = cfg.get("settings", {})
    model = os.environ.get("DIGEST_MODEL") or settings.get("model", "claude-opus-5-5")
    state = {"seen": {}, "last_run": None} if args.reset else load_state()
    first_run = not state["seen"]
    cutoff = datetime.now(timezone.utc) - timedelta(days=settings.get("max_age_days", 7))
    per_source = settings.get("max_items_per_source", 5)
    is_new = lambda url: canonical(url) not in state["seen"]

    items, errors, with_new = [], [], 0
    hashes = {v["hash"] for v in state["seen"].values() if v.get("hash")}
    for src in cfg["sources"]:
        log(f"→ {src['name']}")
        try:
            got = ADAPTERS[src["type"]](src, is_new)
        except Exception as ex:
            errors.append(f"{src['name']}: couldn't fetch ({ex})")
            log(f"   ! {ex}")
            continue
        got.sort(key=lambda it: it["published"] or "", reverse=True)
        skipped = []
        # Never dump an archive. Undated items can't be aged: skip them on the first run only.
        keep = [it for it in got if (parse_date(it["published"]) >= cutoff if it["published"] else not first_run)]
        skipped = [it for it in got if it not in keep]
        got = keep
        for it in [it for it in got if is_promo(it, settings.get("skip_keywords", []))]:
            got.remove(it)
            skipped.append(it)  # recorded as seen below, so it never comes back
            log(f"   (promo, skipped: {it['title']})")
        # Some newsletters re-send the same body under a new title; keep only the newest copy.
        unique = []
        for it in got:
            h = body_hash(it)
            if h and h in hashes:
                skipped.append(it)
                log(f"   (same text as another post, skipped: {it['title']})")
            else:
                unique.append(it)
                if h:
                    hashes.add(h)
        got, overflow = unique[:per_source], unique[per_source:]
        for it in skipped + overflow:  # remember them so they never show up later as "new"
            state["seen"][it["id"]] = {"title": it["title"], "skipped": True, "hash": body_hash(it),
                                       "at": datetime.now(timezone.utc).isoformat()}
        log(f"   {len(got)} new")
        with_new += bool(got)
        items.extend(got)

    client = claude_client()
    note = "" if client else "Excerpts shown: add an API key to get AI summaries."
    succeeded, bad_key = 0, False
    if client and items:
        log(f"Summarizing {len(items)} items with {model}…")
        rejected = threading.Event()

        def attempt(it):
            if rejected.is_set():
                raise cf.CancelledError()
            try:
                return summarize(client, model, it)
            except Exception as ex:
                if getattr(ex, "status_code", None) == 401:
                    rejected.set()  # set in the worker, so no queued item starts after it
                raise

        with cf.ThreadPoolExecutor(max_workers=4) as pool:
            futs = {pool.submit(attempt, it): it for it in items}
            for f in cf.as_completed(futs):
                it = futs[f]
                try:
                    it["summary"] = f.result()
                    succeeded += 1
                except cf.CancelledError:  # not attempted: the key was already rejected
                    it["summary"] = preview(it)
                except Exception as ex:
                    it["summary"] = preview(it)
                    if getattr(ex, "status_code", None) != 401:
                        log(f"   ! summary failed for {it['title']}: {ex}")
                    elif not bad_key:
                        bad_key = True
                        log("   ! Your ANTHROPIC_API_KEY was rejected; check .env")
        note = (f"Summaries by Claude ({model})." if succeeded else
                "AI summaries failed this run (check your API key); showing excerpts.")
        topics = None
        if not bad_key:
            try:
                topics = group_topics(client, model, items)
            except Exception as ex:
                log(f"   ! grouping failed: {ex}")
    else:
        for it in items:
            it["summary"] = preview(it)
        topics = None
    if topics is None:  # fallback: one section per source
        by_src = {}
        for it in items:
            by_src.setdefault(it["source"], []).append(it)
        topics = [{"name": k, "blurb": "", "items": v} for k, v in by_src.items()]

    now = datetime.now().astimezone()
    page = render(topics, {"sources": len(cfg["sources"]), "sources_with_new": with_new,
                           "errors": errors, "note": note}, now)
    OUT_DIR.mkdir(exist_ok=True)
    out = OUT_DIR / f"digest-{now:%Y-%m-%d}.html"
    if not items and out.exists():
        log("Nothing new; keeping today's digest")
    else:
        out.write_text(page)
        (OUT_DIR / "latest.html").write_text(page)
        log(f"Wrote {out}")

    if not args.dry_run:
        for it in items:
            state["seen"][it["id"]] = {"title": it["title"], "hash": body_hash(it), "at": datetime.now(timezone.utc).isoformat()}
        state["last_run"] = datetime.now(timezone.utc).isoformat()
        save_state(state)
    if not args.no_open:
        webbrowser.open(out.as_uri())


if __name__ == "__main__":
    main()
