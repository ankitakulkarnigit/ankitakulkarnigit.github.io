"""Daily games for the Morning Digest web app.

build_crossword() lays a handful of (word, clue) pairs into a small, freeform crossword grid.
FALLBACK_WORDS is used when there is no API key or the model's word list can't be used.
"""
from __future__ import annotations

import random
import re

# Original clues, used only when today's news can't supply words.
FALLBACK_WORDS = [
    ("PIPELINE", "Data flows through it, stage by stage"),
    ("LATENCY", "Delay a fast system tries to shave"),
    ("CACHE", "Keeps recent answers close at hand"),
    ("SHARD", "One slice of a split-up database"),
    ("QUEUE", "Line where messages wait their turn"),
    ("SCHEMA", "Blueprint for a table's columns"),
    ("TOKEN", "Small unit of text a language model reads"),
    ("PROMPT", "What you type to start a chatbot reply"),
    ("VECTOR", "List of numbers that can stand for meaning"),
    ("REPLICA", "Copy of a database kept in sync"),
    ("COMMIT", "Save point in version control"),
    ("BRANCH", "Parallel line of work in git"),
    ("DEPLOY", "Ship code to where users can reach it"),
    ("METRIC", "Number on a dashboard you watch"),
    ("FUNNEL", "Marketing shape that narrows toward a sale"),
    ("COOKIE", "Small browser file ad trackers love"),
    ("BRAND", "What a logo and a promise add up to"),
    ("RESUME", "One-page story of your career"),
    ("MENTOR", "Guide who has walked the path before"),
    ("SALARY", "Number discussed late in a job offer"),
    ("REFERRAL", "A friend's nudge toward an open role"),
    ("SLEEP", "Seven to nine hours of this, ideally"),
    ("PROTEIN", "Macro in eggs, lentils and tofu"),
    ("STRETCH", "Morning move for stiff shoulders"),
    ("HABIT", "Small daily action that compounds"),
    ("FOCUS", "Deep work runs on this"),
    ("JOURNAL", "Notebook for the day's reflections"),
    ("GRATITUDE", "Counting what already went right"),
    ("PATIENCE", "Waiting well, without frustration"),
    ("BALANCE", "Equal footing between work and rest"),
    ("COFFEE", "Classic companion to a morning read"),
    ("SUNRISE", "Moment the day's first light appears"),
    ("KAFKA", "Streaming platform named for a novelist"),
    ("SPARK", "Engine for big data, or a tiny flame"),
    ("PYTHON", "Language with significant whitespace"),
    ("CLOUD", "Someone else's servers, rented by the hour"),
    ("DHARMA", "One's rightful duty, in the Gita"),
    ("KARMA", "Action and its consequences"),
    ("YOGA", "Union of body, mind and breath"),
    ("LOTUS", "Flower that rises clean from muddy water"),
]

WORD_RE = re.compile(r"^[A-Z]{3,9}$")


def clean_words(pairs):
    seen, out = set(), []
    for w, clue in pairs:
        w = re.sub(r"[^A-Za-z]", "", w or "").upper()
        clue = (clue or "").strip()
        if not WORD_RE.match(w) or w in seen or not clue or w.lower() in clue.lower():
            continue
        seen.add(w)
        out.append((w, clue))
    return out


def _try_layout(words, rng, max_words):
    order = sorted(words, key=lambda p: -len(p[0]))
    head, rest = order[0], order[1:]
    rng.shuffle(rest)
    grid, placed = {}, []  # grid: (r, c) -> letter; placed: (word, clue, r, c, dir)
    used_dir = {}  # (r, c) -> set of directions through that cell

    def put(word, clue, r, c, d):
        dr, dc = (0, 1) if d == "across" else (1, 0)
        for i, ch in enumerate(word):
            cell = (r + dr * i, c + dc * i)
            grid[cell] = ch
            used_dir.setdefault(cell, set()).add(d)
        placed.append((word, clue, r, c, d))

    def fits(word, r, c, d):
        dr, dc = (0, 1) if d == "across" else (1, 0)
        pr, pc = (1, 0) if d == "across" else (0, 1)  # perpendicular step
        if (r - dr, c - dc) in grid or (r + dr * len(word), c + dc * len(word)) in grid:
            return -1
        crossings = 0
        for i, ch in enumerate(word):
            cell = (r + dr * i, c + dc * i)
            if cell in grid:
                if grid[cell] != ch or d in used_dir.get(cell, ()):
                    return -1
                crossings += 1
            elif (cell[0] + pr, cell[1] + pc) in grid or (cell[0] - pr, cell[1] - pc) in grid:
                return -1
        return crossings

    put(head[0], head[1], 0, 0, "across")
    for word, clue in rest:
        if len(placed) >= max_words:
            break
        best = None
        for (gr, gc), ch in list(grid.items()):
            for i, wch in enumerate(word):
                if wch != ch:
                    continue
                for d in ("across", "down"):
                    r, c = (gr, gc - i) if d == "across" else (gr - i, gc)
                    score = fits(word, r, c, d)
                    if score > 0:
                        rows = [p for p, _ in grid.items()] + [(r, c), (r + (len(word) - 1) * (d == "down"), c + (len(word) - 1) * (d == "across"))]
                        h = max(p[0] for p in rows) - min(p[0] for p in rows) + 1
                        w = max(p[1] for p in rows) - min(p[1] for p in rows) + 1
                        if h > 11 or w > 11:
                            continue
                        key = (score, -max(h, w), -(h * w), rng.random())
                        if best is None or key > best[0]:
                            best = (key, r, c, d)
        if best:
            put(word, clue, best[1], best[2], best[3])
    return grid, placed


def build_crossword(words, seed: int, max_words: int = 8, tries: int = 300):
    """Returns (crossword dict, list of the words it used)."""
    words = clean_words(words)
    if len(words) < 3:
        return None, []
    rng = random.Random(seed)
    best = None
    for _ in range(tries):
        grid, placed = _try_layout(words, rng, max_words)
        rows = [p[0] for p in grid]; cols = [p[1] for p in grid]
        h, w = max(rows) - min(rows) + 1, max(cols) - min(cols) + 1
        key = (len(placed), -max(h, w), len(grid) / (h * w))
        if best is None or key > best[0]:
            best = (key, grid, placed, min(rows), min(cols), h, w)
    _, grid, placed, r0, c0, h, w = best
    # Number cells in reading order, as printed crosswords do.
    starts = {}
    for word, clue, r, c, d in placed:
        starts.setdefault((r - r0, c - c0), []).append((d, word, clue))
    entries, num = [], 0
    for cell in sorted(starts):
        num += 1
        for d, word, clue in starts[cell]:
            entries.append({"num": num, "dir": d, "row": cell[0], "col": cell[1], "answer": word, "clue": clue})
    rows_out = []
    for r in range(h):
        rows_out.append("".join(grid.get((r + r0, c + c0), "#") for c in range(w)))
    entries.sort(key=lambda e: (e["dir"] != "across", e["num"]))
    return {"width": w, "height": h, "grid": rows_out, "entries": entries}, [p[0] for p in placed]


def scramble_set(words, used, seed: int, n: int = 5):
    """Words for the daily letter shuffle: prefer ones the crossword didn't use."""
    rng = random.Random(seed + 7)
    pool = [p for p in clean_words(words) if p[0] not in used and 4 <= len(p[0]) <= 8]
    if len(pool) < n:
        extra = [p for p in FALLBACK_WORDS if p[0] not in used and p not in pool and 4 <= len(p[0]) <= 8]
        rng.shuffle(extra)
        pool += extra
    return [{"answer": w, "clue": c} for w, c in pool[:n]]


def fallback_words(seed: int, n: int = 16):
    rng = random.Random(seed)
    pool = FALLBACK_WORDS[:]
    rng.shuffle(pool)
    return pool[:n]
