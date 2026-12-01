/* Morning Digest web app.
   Reads data/digest.json (rebuilt daily by GitHub Actions) and data/gita.json.
   Everything personal (name, topics, hidden sources, saved and read posts, game progress)
   is kept in this browser's localStorage and never sent anywhere. */
(function () {
  "use strict";

  var REPO = "ankitakulkarnigit/ankitakulkarnigit.github.io";
  var SOURCES_EDIT_URL = "https://github.com/" + REPO + "/edit/master/morning-digest/sources.json";
  var RUN_URL = "https://github.com/" + REPO + "/actions/workflows/pages.yml";
  var STORE_KEY = "morning-digest:v1";
  var app = document.getElementById("app");
  var DATA = null, GITA = null, WORDS = null, STUDY = null;

  // ------------------------------------------------------------ storage

  var defaults = {
    name: "", topics: [], hiddenSources: [], hideRead: false,
    read: {}, saved: {}, keptVerses: [], lastVisit: null, visitDay: null, visitStamp: null,
    games: {}, streak: { last: null, count: 0, best: 0 }, pending: [], verseOffset: 0,
    welcomed: false, owner: false,
    sleuth: null, sleuthStats: { played: 0, won: 0, dist: [0, 0, 0, 0, 0, 0] },
    study: { done: {}, quiz: {}, ticks: {}, track: "dsa", streak: { last: null, count: 0, best: 0 } }
  };
  var S = load();

  function load() {
    try {
      var raw = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      var s = {};
      Object.keys(defaults).forEach(function (k) { s[k] = raw[k] !== undefined ? raw[k] : JSON.parse(JSON.stringify(defaults[k])); });
      return s;
    } catch (e) { return JSON.parse(JSON.stringify(defaults)); }
  }
  function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) {} }

  // ------------------------------------------------------------ helpers

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function safeUrl(u) { return /^https?:\/\//i.test(u || "") ? u : "#"; }
  function today() { var d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function dayIndex(d) { return Math.floor((d || new Date()).getTime() / 864e5 - (d || new Date()).getTimezoneOffset() / 1440); }
  function fmtDate(iso) {
    if (!iso) return "";
    return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  function ago(iso) {
    var h = Math.round((Date.now() - new Date(iso).getTime()) / 36e5);
    if (h < 1) return "less than an hour ago";
    if (h < 24) return h + (h === 1 ? " hour ago" : " hours ago");
    var d = Math.round(h / 24);
    return d + (d === 1 ? " day ago" : " days ago");
  }
  function greeting() {
    var h = new Date().getHours();
    return h < 5 ? "Hello" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  }
  function hash(str) { var h = 2166136261; for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { return function () { seed = (seed + 0x6D2B79F5) | 0; var t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : (many || one + "s")); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII"];

  // ------------------------------------------------------------ theme

  document.getElementById("themeBtn").addEventListener("click", function () {
    var root = document.documentElement;
    var dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    try { localStorage.setItem("digest-theme", root.dataset.theme); } catch (e) {}
  });

  // ------------------------------------------------------------ data

  function visibleItems() {
    var hidden = S.hiddenSources;
    return DATA.items.filter(function (it) { return hidden.indexOf(it.source) < 0; });
  }
  function itemTopic(it) { return (it.topics && it.topics[0]) || "More reading"; }
  function matchesTopics(it) {
    if (!S.topics.length) return true;
    return (it.topics || []).some(function (t) { return S.topics.indexOf(t) >= 0; });
  }
  function isNew(it) {
    return S.lastVisit && it.published && new Date(it.published) > new Date(S.lastVisit) && !S.read[it.id];
  }

  // ------------------------------------------------------------ views

  var views = { today: viewToday, play: viewPlay, study: viewStudy, saved: viewSaved, sources: viewSources, you: viewYou };

  function route() {
    var name = (location.hash || "#today").slice(1).split("/")[0];
    if (!views[name]) name = "today";
    if (studyTimer) { clearInterval(studyTimer); studyTimer = null; }  // the checkpoint timer stops when you leave
    $$(".tabs a").forEach(function (a) {
      if (a.dataset.tab === name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    app.innerHTML = views[name]();
    (afterRender[name] || function () {})();
    bindCommon();
  }
  var afterRender = {};

  // ---- Today

  function viewToday() {
    var items = visibleItems();
    var shown = items.filter(function (it) { return matchesTopics(it) && !(S.hideRead && S.read[it.id]); });
    var minutes = shown.reduce(function (m, it) { return m + (S.read[it.id] ? 0 : (it.minutes || 3)); }, 0);
    var unread = shown.filter(function (it) { return !S.read[it.id]; }).length;
    var fresh = shown.filter(isNew).length;
    var name = S.name ? ", " + esc(S.name) : "";
    var lede = !items.length ? "Nothing in the last week from your sources. Enjoy the quiet coffee."
      : unread ? plural(unread, "unread piece") + " in your topics, about " + minutes + " min of reading" + (fresh ? ", " + fresh + " new since your last visit." : ".")
      : "You're all caught up. Nice work!";

    var html = '<p class="date">' + esc(new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })) + "</p>" +
      "<h1>" + greeting() + '<span class="hl">' + name + "!</span></h1>" +
      '<p class="lede">' + lede + "</p>" + refreshNote();

    if (!S.welcomed) html += welcomeCard();
    html += gitaCard();
    html += gamesTeaser();
    html += studyTeaser();

    // Topic chips
    var counts = {};
    items.forEach(function (it) { (it.topics || []).forEach(function (t) { counts[t] = (counts[t] || 0) + 1; }); });
    html += '<div class="chips" role="group" aria-label="Filter by topic">' +
      '<button class="chip" type="button" data-topic="" aria-pressed="' + !S.topics.length + '">All</button>' +
      DATA.topics.map(function (t) {
        return '<button class="chip" type="button" data-topic="' + esc(t) + '" aria-pressed="' + (S.topics.indexOf(t) >= 0) + '">' + esc(t) + "<small>" + (counts[t] || 0) + "</small></button>";
      }).join("") + "</div>" +
      '<p class="filters-note"><span>' + (S.topics.length ? "Showing your picks. Tap a topic again to drop it." : "Tap topics to make this page yours.") + "</span>" +
      '<label><input type="checkbox" id="hideRead"' + (S.hideRead ? " checked" : "") + "> Hide what I've read</label></p>";

    // Grouped by first topic, in the order of the topic list
    var groups = {}, order = [];
    shown.forEach(function (it) {
      var t = itemTopic(it);
      if (!groups[t]) { groups[t] = []; order.push(t); }
      groups[t].push(it);
    });
    order.sort(function (a, b) {
      var ia = DATA.topics.indexOf(a), ib = DATA.topics.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    if (!shown.length) {
      html += '<div class="sketch card empty"><p class="big">Nothing here right now</p><p class="muted">' +
        (items.length ? "Try another topic, or show what you've read." : "Check back tomorrow morning.") + "</p></div>";
    }
    order.forEach(function (t, n) {
      html += '<section><div class="section-head"><span class="num">' + pad(n + 1) + "</span><h2>" + esc(t) + "</h2></div>" +
        groups[t].map(entry).join("") + "</section>";
    });
    return html;
  }

  function entry(it) {
    var meta = [esc(it.source)];
    if (it.published) meta.push(fmtDate(it.published));
    if (it.minutes) meta.push(it.minutes + " min read");
    var isSaved = !!S.saved[it.id], isRead = !!S.read[it.id];
    return '<article class="sketch entry' + (isRead ? " read" : "") + '" data-id="' + esc(it.id) + '">' +
      '<p class="meta">' + (isNew(it) ? '<span class="new">new</span>' : "") + "<span>" + meta.join(" · ") + "</span>" +
      (it.topics || []).slice(1).map(function (t) { return '<span class="tag">' + esc(t) + "</span>"; }).join("") + "</p>" +
      '<h3><a href="' + esc(safeUrl(it.url)) + '" target="_blank" rel="noopener" data-open>' + esc(it.title) + "</a></h3>" +
      '<p class="summary">' + esc(it.summary) + "</p>" +
      '<div class="actions">' +
      '<button class="icon-btn" type="button" data-save aria-pressed="' + isSaved + '">' + (isSaved ? "★ Saved" : "☆ Save for later") + "</button>" +
      '<button class="icon-btn" type="button" data-read aria-pressed="' + isRead + '">' + (isRead ? "✓ Read" : "Mark as read") + "</button>" +
      "</div></article>";
  }

  // True when the last build happened before today (in the reader's time zone).
  function isStale() {
    var g = new Date(DATA.generated_at);
    return g.getFullYear() + "-" + pad(g.getMonth() + 1) + "-" + pad(g.getDate()) !== today();
  }

  // The daily build runs on GitHub. Only someone with write access to the repo can start it,
  // so the button links to GitHub's own "Run workflow" page and the site holds no token.
  function refreshNote() {
    if (!isStale()) return "";
    var when = "Last updated " + ago(DATA.generated_at) + ".";
    if (!S.owner) return '<p class="note" style="margin:.4rem 0 0">' + when + " Today's edition is on its way.</p>";
    return '<div class="row" style="margin:.7rem 0 0"><span class="note">' + when + " Today's build hasn't run yet.</span>" +
      '<a class="btn sketch small primary" href="' + RUN_URL + '" target="_blank" rel="noopener" id="refreshBtn">Refresh on GitHub ↻</a></div>' +
      '<p class="note" id="refreshHelp" hidden style="margin:.3rem 0 0">On GitHub, click <b>Run workflow</b>, then <b>Run workflow</b> again. ' +
      "The new digest is live in about 2 minutes. Reload this page then.</p>";
  }

  function welcomeCard() {
    return '<form class="sketch card welcome" id="welcome" style="margin-top:1.4rem">' +
      '<p class="gita-k" style="font-family:var(--hand);font-weight:700;font-size:1.7rem;margin:0 0 .3rem">Make it yours</p>' +
      '<p class="muted" style="margin:0 0 .9rem">Tell me what to call you and pick the topics you care about. It all stays in this browser.</p>' +
      '<label class="field"><span>Your name</span><input type="text" name="name" maxlength="40" autocomplete="given-name" value="' + esc(S.name) + '"></label>' +
      '<p style="font-weight:600;font-size:.9rem;margin:0 0 .25rem">Topics</p><div class="chips" style="margin-top:0">' +
      DATA.topics.map(function (t) {
        return '<button class="chip" type="button" data-pick="' + esc(t) + '" aria-pressed="' + (S.topics.indexOf(t) >= 0) + '">' + esc(t) + "</button>";
      }).join("") + "</div>" +
      '<div class="row" style="margin-top:.6rem"><button class="btn sketch primary" type="submit">Save</button>' +
      '<button class="icon-btn" type="button" data-skip>Skip for now</button></div></form>';
  }

  // The plain-English rendering leads; Arnold's 1885 verse is one tap away.
  function verseBody(p) {
    var original = '<blockquote class="orig">' + esc(p.text) + "</blockquote>" +
      '<p class="orig-src">From <em>' + esc(GITA.title.split(";")[0]) + "</em>, tr. " + esc(GITA.translator) + " (" + GITA.year + ")</p>";
    if (!p.plain) return original;
    return '<p class="plain">' + esc(p.plain) + "</p>" +
      '<details class="orig-wrap"><summary>Read the original 1885 wording</summary>' + original + "</details>";
  }

  function gitaCard() {
    if (!GITA || !GITA.passages.length) return "";
    var list = GITA.passages;
    var i = ((dayIndex() + S.verseOffset) % list.length + list.length) % list.length;
    var p = list[i], kept = S.keptVerses.indexOf(i) >= 0;
    return '<figure class="sketch gita" data-verse="' + i + '">' +
      '<p class="k">' + (S.verseOffset ? "A verse to sit with" : "Today's verse") + "</p>" +
      verseBody(p) +
      '<figcaption class="cite"><span>Bhagavad Gita, Chapter ' + ROMAN[p.chapter] + "</span>" +
      '<span class="row"><button class="icon-btn" type="button" data-verse-step="-1" aria-label="Previous verse">‹</button>' +
      '<button class="icon-btn" type="button" data-keep aria-pressed="' + kept + '">' + (kept ? "♥ Kept" : "♡ Keep") + "</button>" +
      '<button class="icon-btn" type="button" data-verse-step="1" aria-label="Next verse">›</button>' +
      (S.verseOffset ? '<button class="icon-btn" type="button" data-verse-today>Today</button>' : "") + "</span></figcaption></figure>";
  }

  function gamesTeaser() {
    var g = gameState();
    var cw = g.cw.done, sh = g.sh.solved.length, total = DATA.games.shuffle.length;
    var ws = sleuthToday(), wd = ws && ws.done;
    var status = cw && sh >= total && wd ? "All three done today. See you tomorrow!" :
      (cw ? "Crossword done" : "Mini crossword") + " · " + (sh >= total ? "Shuffle done" : "Word shuffle " + sh + "/" + total) +
      " · " + (wd ? "Word Sleuth done" : "Word Sleuth");
    return '<div class="sketch card teaser"><div><p class="k" style="margin:0">Today\'s puzzles' + (DATA.games.from_news ? ", made from today's news" : "") + "</p>" +
      '<p class="muted" style="margin:0;font-size:.92rem">' + status + (S.streak.count ? " · 🔥 " + plural(S.streak.count, "day") + " streak" : "") + "</p></div>" +
      '<a class="btn sketch primary" href="#play">Play</a></div>';
  }

  afterRender.today = function () {
    var w = $("#welcome");
    if (w) {
      $$("[data-pick]", w).forEach(function (b) {
        b.addEventListener("click", function () { b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true"); });
      });
      w.addEventListener("submit", function (e) {
        e.preventDefault();
        S.name = w.elements.name.value.trim().slice(0, 40);
        S.topics = $$("[data-pick]", w).filter(function (b) { return b.getAttribute("aria-pressed") === "true"; }).map(function (b) { return b.dataset.pick; });
        S.welcomed = true; save(); route();
      });
      $("[data-skip]", w).addEventListener("click", function () { S.welcomed = true; save(); route(); });
    }
    $$(".chips [data-topic]").forEach(function (b) {
      b.addEventListener("click", function () {
        var t = b.dataset.topic;
        if (!t) S.topics = [];
        else if (S.topics.indexOf(t) >= 0) S.topics.splice(S.topics.indexOf(t), 1);
        else S.topics.push(t);
        save(); route();
      });
    });
    var rb = $("#refreshBtn");
    if (rb) rb.addEventListener("click", function () { $("#refreshHelp").hidden = false; });
    var hr = $("#hideRead");
    if (hr) hr.addEventListener("change", function () { S.hideRead = hr.checked; save(); route(); });
    $$("[data-verse-step]").forEach(function (b) {
      b.addEventListener("click", function () { S.verseOffset += +b.dataset.verseStep; save(); refreshGita(); });
    });
  };

  function refreshGita() {
    var old = $(".gita");
    if (!old) return;
    old.outerHTML = gitaCard();
    bindCommon();
    $$("[data-verse-step]").forEach(function (b) {
      b.addEventListener("click", function () { S.verseOffset += +b.dataset.verseStep; save(); refreshGita(); });
    });
    var t = $("[data-verse-today]");
    if (t) t.focus();
  }

  // Buttons that appear in several views
  function bindCommon() {
    $$("[data-save]").forEach(function (b) {
      if (b._bound) return; b._bound = true;
      b.addEventListener("click", function () {
        var id = b.closest("[data-id]").dataset.id;
        if (S.saved[id]) delete S.saved[id];
        else {
          var it = DATA.items.filter(function (x) { return x.id === id; })[0];
          if (it) S.saved[id] = { id: it.id, source: it.source, title: it.title, url: it.url, published: it.published, minutes: it.minutes, summary: it.summary, topics: it.topics, savedAt: new Date().toISOString() };
        }
        save(); keepScroll(route);
      });
    });
    $$("[data-read]").forEach(function (b) {
      if (b._bound) return; b._bound = true;
      b.addEventListener("click", function () {
        var id = b.closest("[data-id]").dataset.id;
        if (S.read[id]) delete S.read[id]; else S.read[id] = Date.now();
        save(); keepScroll(route);
      });
    });
    $$("[data-open]").forEach(function (a) {
      if (a._bound) return; a._bound = true;
      a.addEventListener("click", function () {
        var id = a.closest("[data-id]").dataset.id;
        S.read[id] = S.read[id] || Date.now(); save();
        setTimeout(function () { keepScroll(route); }, 300);
      });
    });
    $$("[data-keep]").forEach(function (b) {
      if (b._bound) return; b._bound = true;
      b.addEventListener("click", function () {
        var i = +b.closest("[data-verse]").dataset.verse, k = S.keptVerses.indexOf(i);
        if (k >= 0) S.keptVerses.splice(k, 1); else S.keptVerses.push(i);
        save();
        if (location.hash === "#saved") keepScroll(route); else refreshGita();
      });
    });
    $$("[data-verse-today]").forEach(function (b) {
      if (b._bound) return; b._bound = true;
      b.addEventListener("click", function () { S.verseOffset = 0; save(); refreshGita(); });
    });
  }
  function keepScroll(fn) { var y = window.scrollY; fn(); window.scrollTo(0, y); }

  // ---- Saved

  function viewSaved() {
    var saved = Object.keys(S.saved).map(function (k) { return S.saved[k]; })
      .sort(function (a, b) { return (b.savedAt || "").localeCompare(a.savedAt || ""); });
    var html = "<h1>Saved</h1>" +
      '<p class="lede">' + (saved.length ? plural(saved.length, "piece") + " you kept for later." : "Nothing saved yet. Tap ☆ on any piece to keep it here.") + "</p>";
    html += saved.map(entry).join("");
    if (GITA && S.keptVerses.length) {
      html += '<div class="section-head"><h2>Verses you kept</h2></div>';
      html += S.keptVerses.map(function (i) {
        var p = GITA.passages[i];
        if (!p) return "";
        return '<figure class="sketch gita" data-verse="' + i + '">' + verseBody(p) +
          '<figcaption class="cite"><span>Bhagavad Gita, Chapter ' + ROMAN[p.chapter] + "</span>" +
          '<span class="row"><button class="icon-btn" type="button" data-keep aria-pressed="true">♥ Kept</button></span></figcaption></figure>';
      }).join("");
    }
    return html;
  }

  // ---- Sources

  function viewSources() {
    var known = DATA.sources.map(function (s) { return s.name.toLowerCase(); });
    S.pending = S.pending.filter(function (p) { return known.indexOf(p.name.toLowerCase()) < 0; });
    save();
    var html = "<h1>Sources</h1>" +
      '<p class="lede">Turn off anything you don\'t want in your digest, or add a new newsletter.</p>' +
      '<div class="sketch card" style="margin-top:1.4rem">' +
      DATA.sources.map(function (s) {
        var on = S.hiddenSources.indexOf(s.name) < 0;
        var info = s.error ? "Couldn't fetch it today" : plural(s.count, "piece") + " this week";
        return '<div class="src"><div class="grow"><div class="name"><a href="' + esc(safeUrl(s.home)) + '" target="_blank" rel="noopener">' + esc(s.name) + "</a></div>" +
          '<div class="info">' + esc(s.topic || "") + " · " + info + "</div></div>" +
          '<input class="switch" type="checkbox" data-src="' + esc(s.name) + '" aria-label="Show ' + esc(s.name) + '"' + (on ? " checked" : "") + "></div>";
      }).join("") +
      S.pending.map(function (p) {
        return '<div class="src"><div class="grow"><div class="name">' + esc(p.name) + '</div><div class="info">Waiting for the next daily build</div></div></div>';
      }).join("") + "</div>";

    html += '<div class="section-head"><h2>Add a newsletter</h2></div>' +
      '<form class="sketch card alt" id="addSrc" style="margin-top:1rem">' +
      '<label class="field"><span>Name</span><input type="text" name="name" required maxlength="60" placeholder="e.g. Lenny\'s Newsletter"></label>' +
      '<label class="field"><span>Link (a Substack, a kit.com page, or any RSS feed)</span><input type="url" name="url" required placeholder="https://example.substack.com"></label>' +
      '<label class="field"><span>Topic</span><select name="topic">' + DATA.topics.map(function (t) { return "<option>" + esc(t) + "</option>"; }).join("") + "</select></label>" +
      '<button class="btn sketch primary" type="submit">Add to my digest</button>' +
      '<div id="addOut" hidden></div>' +
      '<p class="note" style="margin-top:.9rem">The digest is built once a day on GitHub, where it fetches each feed and asks Claude for summaries. ' +
      "So a new newsletter is added to <code>sources.json</code> in the repo rather than only in your browser: it then gets summaries, topics and puzzles like the rest, " +
      "and only people who can edit the repo can change the shared list.</p></form>";
    return html;
  }

  function sourceEntry(name, url, topic) {
    var u;
    try { u = new URL(url); } catch (e) { return null; }
    var host = u.hostname.toLowerCase(), home = u.origin + "/";
    var src = { name: name, type: "rss", url: url, home: home, topic: topic };
    if (/\.substack\.com$/.test(host) && !/\/feed\/?$/.test(u.pathname)) src.url = u.origin + "/feed";
    else if (/\.kit\.com$/.test(host)) { src.type = "kit"; src.url = home; }
    return src;
  }

  afterRender.sources = function () {
    $$("[data-src]").forEach(function (c) {
      c.addEventListener("change", function () {
        var n = c.dataset.src, i = S.hiddenSources.indexOf(n);
        if (c.checked && i >= 0) S.hiddenSources.splice(i, 1);
        if (!c.checked && i < 0) S.hiddenSources.push(n);
        save();
      });
    });
    var f = $("#addSrc");
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var src = sourceEntry(f.elements.name.value.trim(), f.elements.url.value.trim(), f.elements.topic.value);
      var out = $("#addOut");
      out.hidden = false;
      if (!src) { out.innerHTML = '<p class="msg">That link doesn\'t look right. Try the full address, starting with https://</p>'; return; }
      var line = "    " + JSON.stringify(src) + ",";
      var copied = false;
      if (navigator.clipboard) navigator.clipboard.writeText(line).then(function () { copied = true; }, function () {});
      S.pending.push({ name: src.name, at: new Date().toISOString() }); save();
      out.innerHTML = '<p style="font-weight:600;margin:1rem 0 .3rem">Almost there: add this line to the <code>"sources"</code> list and commit.</p>' +
        '<pre class="snippet">' + esc(line) + "</pre>" +
        '<div class="row"><a class="btn sketch primary" href="' + SOURCES_EDIT_URL + '" target="_blank" rel="noopener">Open sources.json on GitHub</a>' +
        '<span class="note">It\'s copied to your clipboard. The site rebuilds a few minutes after you commit.</span></div>';
    });
  };

  // ---- You

  function viewYou() {
    var g = S.streak;
    return "<h1>You</h1>" +
      '<p class="lede">Your settings live only in this browser.</p>' +
      '<form class="sketch card" id="you" style="margin-top:1.4rem">' +
      '<label class="field"><span>What should I call you?</span><input type="text" name="name" maxlength="40" value="' + esc(S.name) + '"></label>' +
      '<p style="font-weight:600;font-size:.9rem;margin:0 0 .25rem">Topics you care about (none picked = everything)</p><div class="chips" style="margin-top:0">' +
      DATA.topics.map(function (t) {
        return '<button class="chip" type="button" data-pick="' + esc(t) + '" aria-pressed="' + (S.topics.indexOf(t) >= 0) + '">' + esc(t) + "</button>";
      }).join("") + "</div>" +
      '<div class="row" style="margin-top:.6rem"><button class="btn sketch primary" type="submit">Save</button><span id="youMsg" class="note" role="status"></span></div></form>' +
      '<div class="sketch card alt"><p style="margin:0 0 .5rem"><span class="streak">🔥 ' + plural(g.count, "day") + "</span> puzzle streak · best " + plural(g.best || 0, "day") + "</p>" +
      '<p class="muted" style="margin:0">' + plural(Object.keys(S.read).length, "piece") + " read · " + plural(Object.keys(S.saved).length, "saved") + " · " + plural(S.keptVerses.length, "verse") + " kept</p></div>" +
      '<div class="sketch card alt"><label style="display:flex;gap:.7rem;align-items:center;cursor:pointer;font-weight:600">' +
      '<input class="switch" type="checkbox" id="ownerMode"' + (S.owner ? " checked" : "") + "> I run this digest</label>" +
      '<p class="note" style="margin:.4rem 0 0">Shows a refresh button on days the morning build hasn\'t run yet. It opens the build on GitHub, which only the repo owner can start.</p></div>' +
      studyProgressCard() + videoCard() +
      '<div class="sketch card"><p style="margin:0 0 .6rem;font-weight:600">Start fresh</p>' +
      '<div class="row"><button class="btn sketch small" type="button" data-clear="read">Clear reading history</button>' +
      '<button class="btn sketch small" type="button" data-clear="all">Reset everything</button></div></div>';
  }

  afterRender.you = function () {
    var f = $("#you");
    bindStudyProgress();
    bindVideoCard();
    $("#ownerMode").addEventListener("change", function (e) { S.owner = e.target.checked; save(); });
    $$("[data-pick]", f).forEach(function (b) {
      b.addEventListener("click", function () { b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true"); });
    });
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      S.name = f.elements.name.value.trim().slice(0, 40);
      S.topics = $$("[data-pick]", f).filter(function (b) { return b.getAttribute("aria-pressed") === "true"; }).map(function (b) { return b.dataset.pick; });
      S.welcomed = true; save();
      $("#youMsg").textContent = "Saved.";
    });
    $$("[data-clear]").forEach(function (b) {
      b.addEventListener("click", function () {
        if (b.dataset.clear === "read") S.read = {};
        else { S = JSON.parse(JSON.stringify(defaults)); try { localStorage.removeItem(STORE_KEY); } catch (e) {} }
        save(); route();
      });
    });
  };

  // ------------------------------------------------------------ study

  // Two tracks of lessons from data/study/*.json. A stop opens only when the stop before it is done.
  // Progress is kept in S.study (this browser only); "finished" means passing the quiz and ticking the
  // core practice item, or for a checkpoint, solving both problems and ticking 4 of 6 rubric items.
  var TRACKS = ["dsa", "sd"];
  var quizRun = null, studyTimer = null, timerLeft = 0, timerFor = null;

  function studyState() {
    var s = S.study;
    if (!s || typeof s !== "object") s = S.study = {};
    ["done", "quiz", "ticks"].forEach(function (k) { if (!s[k] || typeof s[k] !== "object") s[k] = {}; });
    if (!s.streak) s.streak = { last: null, count: 0, best: 0 };
    if (TRACKS.indexOf(s.track) < 0) s.track = "dsa";
    return s;
  }
  function stopsOf(t) { return (STUDY && STUDY[t] && STUDY[t].stops) || []; }
  function findStop(id) {
    for (var i = 0; i < TRACKS.length; i++) {
      var list = stopsOf(TRACKS[i]);
      for (var j = 0; j < list.length; j++) if (list[j].id === id) return { track: TRACKS[i], list: list, i: j, stop: list[j] };
    }
    return null;
  }
  function isDone(id) { return !!studyState().done[id]; }
  function isOpen(list, i) { return i === 0 || isDone(list[i - 1].id); }
  function nextStop(t) {
    var list = stopsOf(t);
    for (var i = 0; i < list.length; i++) if (!isDone(list[i].id)) return { stop: list[i], i: i, list: list };
    return null;
  }
  function doneCount(t) { return stopsOf(t).filter(function (s) { return isDone(s.id); }).length; }
  function inline(s) {
    return esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`(.+?)`/g, "<code>$1</code>");
  }
  function ticks(id) { var t = studyState().ticks; return t[id] || (t[id] = {}); }
  function quizNeed(st) { return Math.ceil(st.quiz.length * 0.75); }

  function lessonGate(st) {
    var tk = ticks(st.id), n = st.practice.length;
    var got = st.practice.filter(function (p, i) { return tk["p" + i]; }).length;
    var all = { ok: got === n, text: (st.kind === "contest" ? "Ticked off on the course site" : /-sd-/.test(st.id) && st.kind === "lesson" ? "Session studied and design sketched" : n === 1 ? "Problem solved" : "All " + n + " problems solved") + (n > 1 ? " (" + got + " of " + n + ")" : "") };
    if (st.kind === "checkpoint") {
      var rub = (st.rubric || []).filter(function (r, i) { return tk["r" + i]; }).length;
      return [all, { ok: rub >= 4, text: "Rubric: 4 of " + st.rubric.length + " (you have " + rub + ")" }];
    }
    if (!st.quiz || !st.quiz.length) return [all];
    var best = studyState().quiz[st.id], need = quizNeed(st);
    return [{ ok: best >= need, text: "Quiz: " + need + " of " + st.quiz.length + " or better" + (best != null ? " (best so far " + best + ")" : "") }, all];
  }

  function stickers(t) {
    var sections = [], by = {};
    stopsOf(t).forEach(function (s) {
      if (!by[s.section]) { by[s.section] = []; sections.push(s.section); }
      by[s.section].push(s);
    });
    return '<div class="stickers" aria-label="Section stickers">' + sections.map(function (sec, i) {
      var got = by[sec].every(function (s) { return isDone(s.id); });
      return '<span class="sticker' + (got ? "" : " off") + '" style="--r:' + (i % 2 ? 3 : -4) + 'deg" title="' + (got ? "Earned" : "Finish every stop in this section") + '">' + esc(sec) + "</span>";
    }).join("") + "</div>";
  }

  function viewStudy() {
    if (!STUDY) return '<div class="sketch card empty" style="margin-top:2rem"><p class="big">Lessons didn\'t load</p><p class="muted">Try refreshing in a minute.</p></div>';
    var sub = (location.hash || "").split("/")[1];
    return sub ? viewLesson(decodeURIComponent(sub)) : viewTrail();
  }

  // The course videos are for paying members, so their links are never published in this repo. You load a
  // links file once per browser (from the You tab or the Study tab); it stays in this browser only.
  var VIDEO_KEY = "morning-digest:videos";
  function videoPack() {
    try {
      var old = "morning-digest:s" + "30-videos";  // links saved under the earlier key move over once
      if (!localStorage.getItem(VIDEO_KEY) && localStorage.getItem(old)) { localStorage.setItem(VIDEO_KEY, localStorage.getItem(old)); localStorage.removeItem(old); }
      var v = JSON.parse(localStorage.getItem(VIDEO_KEY) || "null"); return v && typeof v === "object" ? v : null; } catch (e) { return null; }
  }
  function videoPill(p) {
    var m = p.solution && /\/problem\/([a-f0-9]{24})\//.exec(p.solution), pack = m && videoPack();
    var id = pack && pack[m[1]];
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? ' <a class="pill video" href="https://youtu.be/' + id + '" target="_blank" rel="noopener">Video</a>' : "";
  }
  function videoCard() {
    var pack = videoPack(), n = pack ? Object.keys(pack).length : 0;
    return '<details class="sketch card video-card"><summary>' + (n ? "Video links loaded (" + n + ")" : "Add your video links") + "</summary>" +
      '<p class="note">These videos are from a paid course, so they aren\'t published on this site. Load your links file here; it stays in this browser only. Do it once on each device.</p>' +
      '<div class="row"><label class="btn sketch small" for="videoFile">Choose file</label><input type="file" id="videoFile" accept=".json,application/json" class="visually-hidden">' +
      (n ? '<button class="btn sketch small" type="button" id="videoClear">Remove links</button>' : "") + '<span class="note" id="videoMsg" role="status"></span></div></details>';
  }
  function bindVideoCard() {
    var f = $("#videoFile");
    if (!f) return;
    f.addEventListener("change", function () {
      var file = f.files && f.files[0], msg = $("#videoMsg");
      if (!file) return;
      file.text().then(function (t) {
        var x = JSON.parse(t), out = {};
        if (!x || x.kind !== "video-pack" || typeof x.videos !== "object") throw new Error("bad");
        Object.keys(x.videos).forEach(function (k) {
          if (/^[a-f0-9]{24}$/.test(k) && /^[A-Za-z0-9_-]{11}$/.test(x.videos[k])) out[k] = x.videos[k];
        });
        if (!Object.keys(out).length) throw new Error("empty");
        localStorage.setItem(VIDEO_KEY, JSON.stringify(out));
        route();
      }).catch(function () { msg.textContent = "That file didn't work. Use the video-links.json file."; });
    });
    var c = $("#videoClear");
    if (c) c.addEventListener("click", function () { try { localStorage.removeItem(VIDEO_KEY); } catch (e) {} route(); });
  }

  function viewTrail() {
    var ss = studyState(), t = ss.track, list = stopsOf(t), n = doneCount(t), nx = nextStop(t);
    var pct = list.length ? Math.round(n / list.length * 100) : 0;
    var html = '<p class="date">' + esc(new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })) + "</p>" +
      "<h1>Study</h1>" +
      '<p class="lede">One stop at a time. The next lesson opens when you finish this one.</p>' +
      '<div class="track-switch" role="group" aria-label="Track">' + TRACKS.map(function (k) {
        return '<button class="chip" type="button" data-track="' + k + '" aria-pressed="' + (k === t) + '">' + esc(STUDY[k].title) + "<small>" + doneCount(k) + "/" + stopsOf(k).length + "</small></button>";
      }).join("") + "</div>" +
      '<div class="stats">' +
      '<div class="stat sketch"><b>' + n + "</b><span>" + (n === 1 ? "stop" : "stops") + " done</span></div>" +
      '<div class="stat sketch alt"><b>' + ss.streak.count + "</b><span>day study streak</span></div>" +
      '<div class="stat sketch"><b>' + pct + "%</b><span>of the trail</span></div></div>";
    if (nx) {
      html += '<div class="sketch card teaser"><div><p class="k" style="margin:0">Next stop: ' + esc(nx.stop.title) + "</p>" +
        '<p class="muted" style="margin:0;font-size:.92rem">' + (nx.stop.ready ? esc(nx.stop.summary) : "Being written. It will appear here soon.") + "</p></div>" +
        (nx.stop.ready ? '<a class="btn sketch primary" href="#study/' + esc(nx.stop.id) + '">' + (ticks(nx.stop.id).seen ? "Continue" : "Start") + "</a>" : "") + "</div>";
    } else {
      html += '<div class="sketch card teaser"><p class="k" style="margin:0">Trail complete. Brilliant work!</p></div>';
    }
    html += videoCard();
    html += '<div class="meter" role="img" aria-label="' + pct + '% complete"><i style="width:' + pct + '%"></i></div>' + stickers(t) +
      '<div class="section-head"><span class="num">~</span><h2>The trail</h2></div><ol class="trail">' +
      list.map(function (s, i) {
        var head = i === 0 || list[i - 1].section !== s.section ? '<li class="trail-sec">' + esc(s.section) + "</li>" : "";
        var done = isDone(s.id), open = isOpen(list, i), cur = open && !done;
        var state = done ? "done" : cur ? "cur" : "locked", cp = s.kind === "checkpoint";
        var mark = done ? "✓" : cur ? "→" : String(i + 1);
        var title = (done || cur) && s.ready ? '<a class="t" href="#study/' + esc(s.id) + '">' + esc(s.title) + "</a>" : '<span class="t">' + esc(s.title) + "</span>";
        var subline = state === "locked" ? (isOpen(list, i - 1) ? "Opens after " + esc(list[i - 1].title) : "Locked") :
          cur && !s.ready ? "Being written" : esc(s.summary);
        return head + '<li class="stop ' + state + (cp ? " cp" : "") + '"><span class="dot" aria-hidden="true"><span>' + (cp && !done ? "★" : mark) + "</span></span><div>" +
          title + '<div class="s">' + (done ? '<span class="visually-hidden">Done. </span>' : cur ? '<span class="visually-hidden">Current stop. </span>' : '<span class="visually-hidden">Locked. </span>') + subline + "</div></div></li>";
      }).join("") + "</ol>" +
      '<p class="note">Stops follow your curriculum sheet. Problems open on LeetCode, and Solution opens the course page (sign-in needed). Video buttons appear once you load your links file. Progress lives in this browser; move it between devices from the <a href="#you">You</a> tab.</p>';
    return html;
  }

  function viewLesson(id) {
    var f = findStop(id);
    if (!f) return '<p class="crumbs"><a href="#study">← Study</a></p><div class="sketch card empty"><p class="big">No such lesson</p></div>';
    var st = f.stop, list = f.list;
    if (!isOpen(list, f.i)) {
      return '<p class="crumbs"><a href="#study">← Study</a></p><h1>' + esc(st.title) + '</h1><div class="sketch card empty"><p class="big">Locked for now</p>' +
        '<p class="muted">Finish <a href="#study/' + esc(list[f.i - 1].id) + '">' + esc(list[f.i - 1].title) + "</a> first.</p></div>";
    }
    if (!st.ready) {
      return '<p class="crumbs"><a href="#study">← Study</a></p><h1>' + esc(st.title) + '</h1><div class="sketch card empty"><p class="big">Being written</p><p class="muted">' + esc(st.summary) + "</p></div>";
    }
    var tk = ticks(st.id);
    if (!tk.seen) { tk.seen = 1; save(); }
    var head = '<p class="crumbs"><a href="#study">Study</a> · ' + esc(STUDY[f.track].title) + " · Stop " + (f.i + 1) + " of " + list.length + "</p>" +
      "<h1>" + esc(st.title) + "</h1>" +
      '<div class="lesson-meta"><span class="tag">' + (st.minutes || 45) + " min</span>" + (st.set ? '<span class="tag">Set · ' + esc(st.set) + "</span>" : "") +
      (isDone(st.id) ? '<span class="tag done-tag">Done ' + esc(fmtDate(studyState().done[st.id])) + "</span>" : "") + "</div>";
    var html = head + (st.body || []).map(block).join("");
    var cp = st.kind === "checkpoint";
    function stepH(t) { return '<h3 class="step-h">' + t + "</h3>"; }
    if (cp) {
      html += '<div class="sketch card timer-card"><div class="timer" id="timer" role="timer">' + fmtTimer(timerFor === st.id ? timerLeft : (st.minutes || 45) * 60) + "</div>" +
        '<div class="row" style="justify-content:center;margin-top:.6rem"><button class="btn sketch primary" type="button" id="tStart">Start timer</button><button class="btn sketch" type="button" id="tReset">Reset</button></div></div>';
    }
    html += (cp ? "" : stepH(st.kind === "contest" ? "On the course site" : /-sd-/.test(st.id) ? "Do" : "Problems")) +
      st.practice.map(function (p, i) {
        return '<div class="prob"><input type="checkbox" id="pr' + i + '" data-tick="p' + i + '"' + (tk["p" + i] ? " checked" : "") + '><label class="grow" for="pr' + i + '">' +
          (p.url ? '<a href="' + esc(safeUrl(p.url)) + '" target="_blank" rel="noopener">' + esc(p.title) + "</a>" : esc(p.title)) +
          (p.core ? ' <span class="pill core">core</span>' : "") +
          videoPill(p) + (p.solution ? ' <a class="pill" href="' + esc(safeUrl(p.solution)) + '" target="_blank" rel="noopener">Solution</a>' : "") + (p.note ? '<br><span class="note">' + inline(p.note) + "</span>" : "") + "</label></div>";
      }).join("");
    if (cp) {
      html += '<h3 class="step-h">Score yourself</h3><p class="note">Tick what you actually did.</p>' +
        st.rubric.map(function (r, i) {
          return '<label class="rub"><input type="checkbox" data-tick="r' + i + '"' + (tk["r" + i] ? " checked" : "") + "> " + esc(r) + "</label>";
        }).join("");
    } else if (st.quiz && st.quiz.length) {
      quizRun = { id: st.id, answers: {} };
      html += stepH("Quick check") + st.quiz.map(function (q, qi) {
        return '<div class="q"><p>' + (qi + 1) + ". " + inline(q.q) + "</p>" + q.options.map(function (o, oi) {
          return '<button class="opt" type="button" data-q="' + qi + '" data-o="' + oi + '">' + inline(o) + "</button>";
        }).join("") + '<p class="why" hidden></p></div>';
      }).join("");
    }
    var nx = list[f.i + 1];
    html += '<div class="sketch card gate" id="gate"><h3>' + (cp ? "Pass the checkpoint" : "Finish this stop") + '</h3><ul id="gateList"></ul>' +
      '<div class="row">' + (isDone(st.id) ? "" : '<button class="btn sketch primary" type="button" id="complete" disabled>Mark complete</button>') +
      (st.quiz && st.quiz.length ? '<button class="btn sketch" type="button" id="retake">Retake quiz</button>' : "") + "</div>" +
      '<p class="celebrate" id="toast" aria-live="polite">' + (isDone(st.id) && nx ? 'Done. Next up: <a href="#study/' + esc(nx.id) + '">' + esc(nx.title) + "</a>" : "") + "</p>" +
      (cp ? '<p class="note">Didn\'t pass? The stop stays open. Review the lessons it covers and try again the next day.</p>' : "") + "</div>";
    return html;
  }

  function block(b) {
    if (b.h) return '<h3 class="step-h">' + esc(b.h) + "</h3>";
    if (b.p) return "<p>" + inline(b.p) + "</p>";
    if (b.note) return '<div class="sketch card heads-up"><p>' + inline(b.note) + "</p></div>";
    if (b.list) return "<ul class=\"lesson-list\">" + b.list.map(function (x) { return "<li>" + inline(x) + "</li>"; }).join("") + "</ul>";
    if (b.code) return '<pre class="code"><code>' + esc(b.code).replace(/(#[^\n]*)/g, '<span class="c">$1</span>') + "</code></pre>";
    if (b.table) {
      return '<div class="scroll"><table class="trace"><thead><tr>' + b.table.head.map(function (h) { return "<th>" + esc(h) + "</th>"; }).join("") + "</tr></thead><tbody>" +
        b.table.rows.map(function (r) { return "<tr>" + r.map(function (c, i) { return '<td data-l="' + esc(b.table.head[i]) + '">' + inline(c) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table></div>";
    }
    if (b.svg) return '<div class="sketch card fig">' + b.svg + "</div>";  // our own committed file, not user data
    return "";
  }
  function fmtTimer(s) { return pad(Math.floor(s / 60)) + ":" + pad(s % 60); }

  afterRender.study = function () {
    bindVideoCard();
    $$("[data-track]").forEach(function (b) {
      b.addEventListener("click", function () { studyState().track = b.dataset.track; save(); route(); });
    });
    var sub = (location.hash || "").split("/")[1];
    var f = sub && findStop(decodeURIComponent(sub));
    if (!f || !f.stop.ready || !isOpen(f.list, f.i)) return;
    var st = f.stop, tk = ticks(st.id);

    function paintGate() {
      var g = lessonGate(st), gl = $("#gateList");
      gl.innerHTML = g.map(function (x) { return '<li class="' + (x.ok ? "ok" : "") + '">' + esc(x.text) + "</li>"; }).join("");
      var btn = $("#complete");
      if (btn) btn.disabled = !g.every(function (x) { return x.ok; });
    }
    $$("[data-tick]").forEach(function (c) {
      c.addEventListener("change", function () {
        if (c.checked) tk[c.dataset.tick] = 1; else delete tk[c.dataset.tick];
        save(); paintGate();
      });
    });
    $$(".opt").forEach(function (b) {
      b.addEventListener("click", function () {
        var qi = +b.dataset.q, oi = +b.dataset.o, q = st.quiz[qi], box = b.closest(".q");
        if (qi in quizRun.answers) return;
        quizRun.answers[qi] = oi === q.answer;
        $$(".opt", box).forEach(function (o) {
          o.disabled = true;
          if (+o.dataset.o === q.answer) o.classList.add("right");
        });
        if (oi !== q.answer) b.classList.add("wrong");
        var why = $(".why", box);
        why.innerHTML = (oi === q.answer ? "<b>Right.</b> " : "<b>Not quite.</b> ") + inline(q.why);
        why.hidden = false;
        var answered = Object.keys(quizRun.answers).length;
        if (answered === st.quiz.length) {
          var score = Object.keys(quizRun.answers).filter(function (k) { return quizRun.answers[k]; }).length;
          var qs = studyState().quiz;
          if (qs[st.id] == null || score > qs[st.id]) qs[st.id] = score;
          save();
          $("#toast").textContent = score >= quizNeed(st) ? "Quiz passed: " + score + " of " + st.quiz.length + "." : score + " of " + st.quiz.length + ". Read the notes above and retake it.";
        }
        paintGate();
      });
    });
    var rt = $("#retake");
    if (rt) rt.addEventListener("click", function () {
      quizRun.answers = {};
      $$(".opt").forEach(function (o) { o.disabled = false; o.classList.remove("right", "wrong"); });
      $$(".why").forEach(function (w) { w.hidden = true; });
      $("#toast").textContent = "";
      var first = $(".opt"); if (first) first.closest(".q").scrollIntoView({ behavior: "smooth", block: "start" });
    });
    var cb = $("#complete");
    if (cb) cb.addEventListener("click", function () {
      var ss = studyState();
      ss.done[st.id] = today();
      var d = dayIndex(), k = ss.streak;
      if (k.last !== d) { k.count = k.last === d - 1 ? k.count + 1 : 1; k.last = d; k.best = Math.max(k.best || 0, k.count); }
      save(); route();
      var t = $("#toast");
      var nx = f.list[f.i + 1];
      if (t) t.innerHTML = nx ? "Stop complete! " + '<a href="#study/' + esc(nx.id) + '">' + esc(nx.title) + "</a> is now open." : "Trail complete. Brilliant work!";
      if (t) t.scrollIntoView({ block: "center" });
    });
    var ts = $("#tStart");
    if (ts) {
      if (timerFor !== st.id) { timerFor = st.id; timerLeft = (st.minutes || 45) * 60; }
      var show = function () { var el = $("#timer"); if (el) el.textContent = fmtTimer(timerLeft); };
      ts.addEventListener("click", function () {
        if (studyTimer) { clearInterval(studyTimer); studyTimer = null; ts.textContent = "Resume"; return; }
        if (!timerLeft) return;
        ts.textContent = "Pause";
        studyTimer = setInterval(function () {
          timerLeft = Math.max(0, timerLeft - 1); show();
          if (!timerLeft) { clearInterval(studyTimer); studyTimer = null; ts.textContent = "Time's up"; }
        }, 1000);
      });
      $("#tReset").addEventListener("click", function () {
        if (studyTimer) clearInterval(studyTimer);
        studyTimer = null; timerLeft = (st.minutes || 45) * 60; show(); ts.textContent = "Start timer";
      });
    }
    paintGate();
  };

  // Today: a nudge toward the next stop in each track.
  function studyTeaser() {
    if (!STUDY) return "";
    var rows = TRACKS.map(function (t) {
      var nx = nextStop(t);
      if (!nx) return "<li>" + esc(STUDY[t].title) + ": trail complete</li>";
      return "<li>" + esc(STUDY[t].title) + ": " + (nx.stop.ready ? '<a href="#study/' + esc(nx.stop.id) + '">' + esc(nx.stop.title) + "</a>" : esc(nx.stop.title) + " (being written)") + "</li>";
    }).join("");
    var k = studyState().streak, alive = k.last != null && k.last >= dayIndex() - 1 && k.count;
    return '<div class="sketch card teaser study-teaser"><div><p class="k" style="margin:0">Continue studying</p>' +
      '<ul class="next-list">' + rows + "</ul>" + (alive ? '<p class="note" style="margin:0">' + plural(k.count, "day") + " study streak</p>" : "") + "</div>" +
      '<a class="btn sketch primary" href="#study">Study</a></div>';
  }

  // You: move progress between browsers with a copy-paste code.
  function studyProgressCard() {
    var ss = studyState(), n = Object.keys(ss.done).length;
    return '<div class="sketch card"><p style="margin:0 0 .3rem;font-weight:600">Study progress</p>' +
      '<p class="muted" style="margin:0 0 .6rem">' + plural(n, "stop") + " done · " + plural(ss.streak.count, "day") + " streak · best " + plural(ss.streak.best || 0, "day") + "</p>" +
      '<p class="note" style="margin:0 0 .6rem">Progress is saved in this browser only. To carry it to another device, copy this code there and paste it into Import.</p>' +
      '<label class="field"><span>Your progress code</span><textarea id="studyCode" rows="3" readonly></textarea></label>' +
      '<div class="row"><button class="btn sketch small" type="button" id="studyCopy">Copy code</button><span class="note" id="studyCopyMsg" role="status"></span></div>' +
      '<label class="field" style="margin-top:1rem"><span>Import a code from another device</span><textarea id="studyImport" rows="3"></textarea></label>' +
      '<div class="row"><button class="btn sketch small" type="button" id="studyImportBtn">Import</button><span class="note" id="studyImportMsg" role="status"></span></div></div>';
  }
  function bindStudyProgress() {
    var code = $("#studyCode");
    if (!code) return;
    code.value = btoa(unescape(encodeURIComponent(JSON.stringify(studyState()))));
    $("#studyCopy").addEventListener("click", function () {
      code.select();
      var ok = function () { $("#studyCopyMsg").textContent = "Copied."; };
      if (navigator.clipboard) navigator.clipboard.writeText(code.value).then(ok, function () { $("#studyCopyMsg").textContent = "Select the code and copy it."; });
      else { try { document.execCommand("copy"); ok(); } catch (e) {} }
    });
    $("#studyImportBtn").addEventListener("click", function () {
      var msg = $("#studyImportMsg");
      try {
        var x = JSON.parse(decodeURIComponent(escape(atob($("#studyImport").value.trim()))));
        if (!x || typeof x.done !== "object") throw new Error("bad");
        var ss = studyState();
        Object.keys(x.done).forEach(function (id) { if (typeof x.done[id] === "string" && (!ss.done[id] || x.done[id] < ss.done[id])) ss.done[id] = x.done[id]; });
        Object.keys(x.quiz || {}).forEach(function (id) { var v = +x.quiz[id]; if (v >= 0 && !(ss.quiz[id] >= v)) ss.quiz[id] = v; });
        Object.keys(x.ticks || {}).forEach(function (id) {
          var t = x.ticks[id]; if (!t || typeof t !== "object") return;
          var mine = ss.ticks[id] || (ss.ticks[id] = {});
          Object.keys(t).forEach(function (k) { if (t[k]) mine[k] = 1; });
        });
        if (x.streak && (x.streak.best || 0) > (ss.streak.best || 0)) ss.streak.best = x.streak.best;
        if (x.streak && x.streak.last != null && (ss.streak.last == null || x.streak.last > ss.streak.last)) { ss.streak.last = x.streak.last; ss.streak.count = x.streak.count; }
        save();
        msg.textContent = "Imported. You now have " + plural(Object.keys(ss.done).length, "stop") + " done.";
        code.value = btoa(unescape(encodeURIComponent(JSON.stringify(ss))));
      } catch (e) { msg.textContent = "That code didn't work. Copy it again from the other device."; }
    });
  }

  // ------------------------------------------------------------ games

  function gameState() {
    var d = DATA.games.date;
    var g = S.games[d];
    if (!g) {
      g = S.games[d] = { cw: { cells: {}, done: false }, sh: { solved: [], hints: {} } };
      var keys = Object.keys(S.games).sort();
      while (keys.length > 7) delete S.games[keys.shift()];  // keep a week
    }
    return g;
  }

  // ---- Word Sleuth: a daily five-letter word, six guesses.

  function loadWords() {
    if (WORDS) return Promise.resolve(WORDS);
    return fetch("data/words.json").then(function (r) { return r.json(); }).then(function (w) {
      var valid = {};
      w.valid.split(" ").forEach(function (x) { valid[x] = 1; });
      // A fixed shuffle of the answer list, walked one word per day, so words don't repeat for over a year.
      var order = w.answers.slice(), r = rng(20261130);
      for (var j = order.length - 1; j > 0; j--) { var k = Math.floor(r() * (j + 1)), t = order[j]; order[j] = order[k]; order[k] = t; }
      WORDS = { order: order, valid: valid };
      return WORDS;
    });
  }
  function sleuthAnswer() { var n = WORDS.order.length; return WORDS.order[((dayIndex() % n) + n) % n].toUpperCase(); }
  function sleuthToday() { return S.sleuth && S.sleuth.date === today() ? S.sleuth : null; }

  // Marks for one guess: "hit" right spot, "near" elsewhere in the word, "miss" otherwise. Handles repeated letters.
  function sleuthMarks(guess, answer) {
    var marks = [], left = {}, i;
    for (i = 0; i < 5; i++) {
      if (guess[i] === answer[i]) marks[i] = "hit"; else left[answer[i]] = (left[answer[i]] || 0) + 1;
    }
    for (i = 0; i < 5; i++) {
      if (marks[i]) continue;
      if (left[guess[i]]) { marks[i] = "near"; left[guess[i]]--; } else marks[i] = "miss";
    }
    return marks;
  }

  function setupSleuth() {
    var box = $("#sleuth");
    if (!box) return;
    if (!sleuthToday()) { S.sleuth = { date: today(), guesses: [], done: false, won: false, hints: [] }; save(); }
    if (!S.sleuth.hints) S.sleuth.hints = [];
    var st = S.sleuth, answer = sleuthAnswer(), typed = "", msg = "";
    var rows = ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"];
    var said = { hit: "right spot", near: "wrong spot", miss: "not in word" };

    function render() {
      var best = {}, rank = { hit: 3, near: 2, miss: 1 };
      st.guesses.forEach(function (gs) {
        sleuthMarks(gs, answer).forEach(function (m, i) {
          var c = gs[i];
          if (!best[c] || rank[m] > rank[best[c]]) best[c] = m;
        });
      });
      var grid = "";
      for (var r = 0; r < 6; r++) {
        var gs = st.guesses[r], marks = gs ? sleuthMarks(gs, answer) : null;
        var word = gs || (r === st.guesses.length && !st.done ? typed : "");
        grid += '<div class="sl-row"' + (marks ? ' aria-label="Guess ' + (r + 1) + ": " + gs + ", " +
          marks.map(function (m, i) { return gs[i] + " " + said[m]; }).join(", ") + '"' : "") + ">";
        for (var i = 0; i < 5; i++) {
          var ch = word[i] || "", rot = ((hash(r + "," + i) % 7) - 3) * 0.6;
          grid += '<span class="sl-tile' + (marks ? " " + marks[i] : ch ? " filled" : "") + '" style="--r:' + rot + 'deg">' + esc(ch) + "</span>";
        }
        grid += "</div>";
      }
      var kb = rows.map(function (row, ri) {
        return '<div class="kb-row">' + (ri === 2 ? '<button type="button" class="kb wide" data-k="ENTER">Enter</button>' : "") +
          row.split("").map(function (c) { return '<button type="button" class="kb ' + (best[c] || "") + '" data-k="' + c + '">' + c + "</button>"; }).join("") +
          (ri === 2 ? '<button type="button" class="kb wide" data-k="BACK" aria-label="Delete letter">⌫</button>' : "") + "</div>";
      }).join("");
      var end = "";
      if (st.done) {
        var t = S.sleuthStats;
        end = '<p class="celebrate">' + (st.won ? ["First try?! ✦", "Brilliant ✦", "Sharp! ✦", "Nicely done ✦", "Got it ✦", "Phew, just in time ✦"][st.guesses.length - 1] : "Today's word was " + esc(answer)) + "</p>" +
          '<p class="note">' + (st.won && st.hints.length ? "Solved with " + plural(st.hints.length, "hint") + " · " : "") +
          "Played " + t.played + " · won " + Math.round(100 * t.won / Math.max(1, t.played)) + "% · a new word tomorrow.</p>";
      }
      var hintLine = st.hints.length ? '<p class="note sl-hints">' + st.hints.slice().sort().map(function (i) {
        return "Letter " + (i + 1) + " is <b>" + esc(answer[i]) + "</b>";
      }).join(" · ") + "</p>" : "";
      var canHint = !st.done && st.hints.length < 3 && unknownSpots().length > 1;
      box.innerHTML = '<div class="sl-grid" role="group" aria-label="Guesses">' + grid + "</div>" + hintLine +
        (st.done ? "" : '<p style="margin:.5rem 0 0"><button class="btn sketch small" type="button" id="slHint"' + (canHint ? "" : " disabled") + ">Hint: reveal a letter" +
          (st.hints.length ? " (" + (3 - st.hints.length) + " left)" : "") + "</button></p>") +
        '<p class="sl-msg" role="status">' + esc(msg) + "</p>" + end +
        (st.done ? "" : '<div class="kb-wrap" role="group" aria-label="Keyboard">' + kb + "</div>");
      $$("[data-k]", box).forEach(function (b) { b.addEventListener("click", function () { press(b.dataset.k); }); });
      var hb = $("#slHint", box);
      if (hb) hb.addEventListener("click", function () {
        var spots = unknownSpots();
        if (!spots.length || st.hints.length >= 3) return;
        st.hints.push(spots[0]); save(); msg = ""; render();
      });
    }

    // Positions not yet found in a guess and not yet hinted, left to right.
    function unknownSpots() {
      var out = [];
      for (var i = 0; i < 5; i++) {
        var found = st.guesses.some(function (gs) { return gs[i] === answer[i]; });
        if (!found && st.hints.indexOf(i) < 0) out.push(i);
      }
      return out;
    }

    function press(k) {
      if (st.done) return;
      msg = "";
      if (k === "BACK") typed = typed.slice(0, -1);
      else if (k === "ENTER") {
        if (typed.length < 5) msg = "Five letters, please.";
        else if (!WORDS.valid[typed.toLowerCase()]) msg = "Not in my word list. Try another.";
        else {
          st.guesses.push(typed); typed = "";
          var last = st.guesses[st.guesses.length - 1];
          if (last === answer || st.guesses.length === 6) {
            st.done = true; st.won = last === answer;
            var t = S.sleuthStats; t.played++;
            if (st.won) { t.won++; t.dist[st.guesses.length - 1]++; }
            markPlayed();
          }
          save();
        }
      } else if (/^[A-Z]$/.test(k) && typed.length < 5) typed += k;
      render();
    }

    function onKey(e) {
      if (!document.body.contains(box)) { document.removeEventListener("keydown", onKey); return; }
      var t = e.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Enter") { if (t && t.tagName === "BUTTON" && !t.dataset.k) return; e.preventDefault(); press("ENTER"); }
      else if (e.key === "Backspace") { e.preventDefault(); press("BACK"); }
      else if (/^[a-zA-Z]$/.test(e.key)) press(e.key.toUpperCase());
    }
    document.addEventListener("keydown", onKey);
    render();
  }

  function hintNote(n) { return n ? " (" + plural(n, "hint") + ")" : ""; }

  function markPlayed() {
    var d = today();
    var s = S.streak;
    if (s.last === d) return;
    var y = new Date(); y.setDate(y.getDate() - 1);
    var yd = y.getFullYear() + "-" + pad(y.getMonth() + 1) + "-" + pad(y.getDate());
    s.count = s.last === yd ? s.count + 1 : 1;
    s.best = Math.max(s.best || 0, s.count);
    s.last = d;
    save();
  }

  function viewPlay() {
    var g = gameState(), cw = DATA.games.crossword;
    var html = "<h1>Play</h1>" +
      '<p class="lede">' + (DATA.games.from_news ? "Three small puzzles for your coffee break. The crossword and shuffle come from today's stories." : "Three small puzzles for your coffee break.") +
      (S.streak.count ? ' <span class="streak">🔥 ' + plural(S.streak.count, "day") + "</span>" : "") + "</p>";

    // Crossword
    html += '<div class="section-head"><span class="num">01</span><h2>Mini crossword</h2></div>' +
      '<p class="muted" style="margin:.3rem 0 0;font-size:.92rem">Click a square and type. Click it again to switch between across and down.</p>';
    if (cw) {
      var nums = {};
      cw.entries.forEach(function (e) { nums[e.row + "," + e.col] = e.num; });
      var cells = "";
      for (var r = 0; r < cw.height; r++) for (var c = 0; c < cw.width; c++) {
        var ch = cw.grid[r][c], k = r + "," + c;
        if (ch === "#") cells += '<div class="cell block"></div>';
        else cells += '<div class="cell" data-cell="' + k + '">' + (nums[k] ? "<b>" + nums[k] + "</b>" : "") +
          '<input maxlength="1" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Row ' + (r + 1) + ", column " + (c + 1) + '" value="' + esc(g.cw.cells[k] || "") + '"></div>';
      }
      html += '<div class="cur-clue" id="curClue" aria-live="polite"></div>' +
        '<div class="cw-wrap"><div class="cw" id="cw" style="grid-template-columns:repeat(' + cw.width + ',auto)">' + cells + "</div>" +
        '<div class="clues">' + ["across", "down"].map(function (d) {
          return "<h4>" + (d === "across" ? "Across" : "Down") + "</h4><ol>" + cw.entries.filter(function (e) { return e.dir === d; }).map(function (e) {
            return '<li data-clue="' + e.num + d + '"><b>' + e.num + "</b>" + esc(e.clue) + "</li>";
          }).join("") + "</ol>";
        }).join("") + "</div></div>" +
        '<div class="row" style="margin-top:.8rem"><button class="btn sketch small" type="button" id="cwHint">Hint: fill a square</button>' +
        '<button class="btn sketch small" type="button" id="cwCheck">Check</button>' +
        '<button class="btn sketch small" type="button" id="cwReveal">Reveal</button>' +
        '<span id="cwMsg" class="celebrate" role="status">' + (g.cw.done ? (g.cw.revealed ? "Revealed" : "Solved! ✦" + hintNote(g.cw.hints)) : "") + "</span></div>";
    }

    // Shuffle
    var sh = DATA.games.shuffle;
    html += '<div class="section-head"><span class="num">02</span><h2>Word shuffle</h2></div>' +
      '<p class="muted" style="margin:.3rem 0 .6rem;font-size:.92rem">Unscramble each word. The clue tells you what it means' + (DATA.games.from_news ? " in today's news." : ".") + "</p>" +
      '<ol class="shuffle-list">' + sh.map(function (w, i) {
        var ok = g.sh.solved.indexOf(i) >= 0, hint = g.sh.hints[i] || 0;
        var letters = ok ? w.answer.split("") : scramble(w.answer, i);
        var rnd = rng(hash(w.answer));
        return '<li data-sh="' + i + '"' + (ok ? ' class="ok"' : "") + '><div class="tiles" aria-label="Letters: ' + letters.join(" ") + '">' + letters.map(function (ch) {
          return '<span class="tile" style="--r:' + ((rnd() * 8 - 4).toFixed(1)) + 'deg">' + esc(ch) + "</span>";
        }).join("") + "</div>" +
          '<p class="clue">' + esc(w.clue) + (hint && !ok ? " · starts with <b>" + esc(w.answer.slice(0, hint)) + "</b>" : "") + "</p>" +
          (ok ? '<p class="msg">✓ ' + esc(w.answer) + "</p>" :
            '<form><input type="text" aria-label="Your answer" maxlength="' + w.answer.length + '" autocomplete="off" spellcheck="false">' +
            '<button class="btn sketch small" type="submit">Check</button>' +
            '<button class="icon-btn" type="button" data-hint' + (hint >= w.answer.length - 1 ? " disabled" : "") + '>Hint: next letter</button><span class="msg" role="status"></span></form>') + "</li>";
      }).join("") + "</ol>" +
      '<p class="celebrate" id="shMsg">' + (g.sh.solved.length >= sh.length ? (sh.length === 2 ? "Both" : "All " + sh.length) + " unscrambled! ✦" +
        hintNote(Object.keys(g.sh.hints).reduce(function (n, k) { return n + g.sh.hints[k]; }, 0)) : "") + "</p>";
    html += '<div class="section-head"><span class="num">03</span><h2>Word Sleuth</h2></div>' +
      '<p class="muted" style="margin:.3rem 0 .6rem;font-size:.92rem">Find today\'s five-letter word in six guesses. ' +
      '<span class="key-demo hit">A</span> right spot · <span class="key-demo near">B</span> in the word, wrong spot · <span class="key-demo miss">C</span> not in the word</p>' +
      '<div id="sleuth"><p class="muted">Loading…</p></div>';
    return html;
  }

  function scramble(word, i) {
    var r = rng(hash(DATA.games.date + word + i)), a = word.split(""), tries = 0;
    do {
      for (var j = a.length - 1; j > 0; j--) { var k = Math.floor(r() * (j + 1)), t = a[j]; a[j] = a[k]; a[k] = t; }
    } while (a.join("") === word && ++tries < 10);
    return a;
  }

  afterRender.play = function () {
    var g = gameState(), cw = DATA.games.crossword;
    if (cw) setupCrossword(g, cw);
    loadWords().then(setupSleuth, function () { $("#sleuth").innerHTML = '<p class="muted">Word Sleuth didn\'t load. Try refreshing.</p>'; });
    $$("[data-sh]").forEach(function (li) {
      var f = $("form", li);
      if (!f) return;
      var i = +li.dataset.sh, w = DATA.games.shuffle[i];
      f.addEventListener("submit", function (e) {
        e.preventDefault();
        var guess = f.elements[0].value.trim().toUpperCase();
        if (guess === w.answer) {
          g.sh.solved.push(i); save();
          if (g.sh.solved.length >= DATA.games.shuffle.length) markPlayed();
          keepScroll(route);
          var next = $(".shuffle-list li:not(.ok) input"); if (next) next.focus({ preventScroll: true });
        } else {
          $(".msg", f).textContent = guess ? "Not quite. Try again!" : "";
        }
      });
      $("[data-hint]", f).addEventListener("click", function () {
        g.sh.hints[i] = Math.min((g.sh.hints[i] || 0) + 1, w.answer.length - 1); save();
        keepScroll(route);
      });
    });
  };

  function setupCrossword(g, cw) {
    var grid = $("#cw"), dir = "across", cur = null;
    var answer = {};
    cw.entries.forEach(function (e) {
      for (var i = 0; i < e.answer.length; i++) {
        var r = e.row + (e.dir === "down" ? i : 0), c = e.col + (e.dir === "across" ? i : 0);
        answer[r + "," + c] = e.answer[i];
      }
    });
    function cellAt(r, c) { return grid.querySelector('[data-cell="' + r + "," + c + '"]'); }
    function rc(cell) { return cell.dataset.cell.split(",").map(Number); }
    function wordOf(cell, d) {
      var p = rc(cell);
      return cw.entries.filter(function (e) {
        if (e.dir !== d) return false;
        return d === "across" ? p[0] === e.row && p[1] >= e.col && p[1] < e.col + e.answer.length
          : p[1] === e.col && p[0] >= e.row && p[0] < e.row + e.answer.length;
      })[0];
    }
    function cellsOf(e) {
      var out = [];
      for (var i = 0; i < e.answer.length; i++) out.push(cellAt(e.row + (e.dir === "down" ? i : 0), e.col + (e.dir === "across" ? i : 0)));
      return out;
    }
    function paint() {
      $$(".cell", grid).forEach(function (c) { c.classList.remove("word", "cur"); });
      $$(".clues li").forEach(function (li) { li.classList.remove("on"); });
      cw.entries.forEach(function (e) {
        var done = cellsOf(e).every(function (c) { return $("input", c).value.toUpperCase() === e.answer[cellsOf(e).indexOf(c)]; });
        var li = $('[data-clue="' + e.num + e.dir + '"]'); if (li) li.classList.toggle("done", done);
      });
      if (!cur) { $("#curClue").textContent = "Pick a square to start."; return; }
      var e = wordOf(cur, dir) || wordOf(cur, dir = dir === "across" ? "down" : "across");
      if (e) {
        cellsOf(e).forEach(function (c) { c.classList.add("word"); });
        $('[data-clue="' + e.num + e.dir + '"]').classList.add("on");
        $("#curClue").textContent = e.num + " " + (e.dir === "across" ? "Across" : "Down") + ": " + e.clue;
      }
      cur.classList.add("cur");
    }
    function focusCell(c) { if (c) { cur = c; $("input", c).focus(); paint(); } }
    function step(delta) {
      var p = rc(cur), r = p[0], c = p[1];
      var dr = dir === "down" ? delta : 0, dc = dir === "across" ? delta : 0;
      var n = cellAt(r + dr, c + dc);
      if (n) focusCell(n);
    }
    function persist() {
      g.cw.cells = {};
      $$(".cell[data-cell]", grid).forEach(function (c) { var v = $("input", c).value.toUpperCase(); if (v) g.cw.cells[c.dataset.cell] = v; });
      var full = Object.keys(answer).every(function (k) { return g.cw.cells[k] === answer[k]; });
      if (full && !g.cw.done) {
        g.cw.done = true; markPlayed();
        $("#cwMsg").textContent = "Solved! ✦" + hintNote(g.cw.hints);
        $$(".cell[data-cell]", grid).forEach(function (c) { c.classList.add("solved"); });
      }
      save();
    }

    $$(".cell[data-cell]", grid).forEach(function (cell) {
      var inp = $("input", cell);
      if (g.cw.done) cell.classList.add("solved");
      if ((g.cw.hinted || []).indexOf(cell.dataset.cell) >= 0) cell.classList.add("hinted");
      inp.addEventListener("mousedown", function (ev) {
        if (cur === cell) { ev.preventDefault(); dir = dir === "across" ? "down" : "across"; paint(); }
      });
      inp.addEventListener("focus", function () { cur = cell; paint(); inp.select(); });
      inp.addEventListener("keydown", function (ev) {
        var k = ev.key;
        if (/^[a-zA-Z]$/.test(k)) {
          ev.preventDefault(); inp.value = k.toUpperCase(); cell.classList.remove("wrong"); persist(); step(1);
        } else if (k === "Backspace") {
          ev.preventDefault();
          if (inp.value) { inp.value = ""; persist(); paint(); } else { step(-1); $("input", cur).value = ""; persist(); paint(); }
        } else if (k === "ArrowRight" || k === "ArrowLeft" || k === "ArrowUp" || k === "ArrowDown") {
          ev.preventDefault();
          var want = (k === "ArrowRight" || k === "ArrowLeft") ? "across" : "down";
          if (dir !== want) { dir = want; paint(); } else step(k === "ArrowRight" || k === "ArrowDown" ? 1 : -1);
        } else if (k === " " ) {
          ev.preventDefault(); dir = dir === "across" ? "down" : "across"; paint();
        } else if (k === "Tab") {
          // let Tab leave the grid normally
        } else if (k.length === 1) {
          ev.preventDefault();
        }
      });
      // Phones send text through `input`, not keydown
      inp.addEventListener("input", function () {
        var v = inp.value.replace(/[^a-z]/gi, "").slice(-1).toUpperCase();
        inp.value = v; persist(); if (v) step(1); else paint();
      });
    });
    $$(".clues li").forEach(function (li) {
      li.addEventListener("click", function () {
        var m = li.dataset.clue.match(/^(\d+)(across|down)$/);
        var e = cw.entries.filter(function (x) { return x.num === +m[1] && x.dir === m[2]; })[0];
        dir = e.dir;
        var empty = cellsOf(e).filter(function (c) { return !$("input", c).value; })[0];
        focusCell(empty || cellsOf(e)[0]);
      });
    });
    $("#cwCheck").addEventListener("click", function () {
      var wrong = 0;
      $$(".cell[data-cell]", grid).forEach(function (c) {
        var v = $("input", c).value.toUpperCase(), bad = v && v !== answer[c.dataset.cell];
        c.classList.toggle("wrong", !!bad); if (bad) wrong++;
      });
      if (!g.cw.done) $("#cwMsg").textContent = wrong ? plural(wrong, "square") + " to fix" : "So far so good!";
    });
    $("#cwHint").addEventListener("click", function () {
      if (g.cw.done) return;
      function needs(c) { return $("input", c).value.toUpperCase() !== answer[c.dataset.cell]; }
      // The selected square if it needs it, else the next one in the selected word, else the first anywhere.
      var target = cur && needs(cur) ? cur : null;
      if (!target && cur) { var e = wordOf(cur, dir); if (e) target = cellsOf(e).filter(needs)[0]; }
      if (!target) target = $$(".cell[data-cell]", grid).filter(needs)[0];
      if (!target) return;
      $("input", target).value = answer[target.dataset.cell];
      target.classList.remove("wrong"); target.classList.add("hinted");
      g.cw.hints = (g.cw.hints || 0) + 1;
      g.cw.hinted = (g.cw.hinted || []).concat(target.dataset.cell);
      cur = target; persist(); paint();
      if (!g.cw.done) $("#cwMsg").textContent = plural(g.cw.hints, "hint") + " used";
    });
    $("#cwReveal").addEventListener("click", function () {
      $$(".cell[data-cell]", grid).forEach(function (c) { $("input", c).value = answer[c.dataset.cell]; c.classList.remove("wrong"); });
      g.cw.revealed = true;
      g.cw.cells = JSON.parse(JSON.stringify(answer)); g.cw.done = true; save();
      $("#cwMsg").textContent = "Revealed. Tomorrow's a new one!";
      $$(".cell[data-cell]", grid).forEach(function (c) { c.classList.add("solved"); });
      paint();
    });
    paint();
  }

  // ------------------------------------------------------------ start

  function start() {
    Promise.all([
      fetch("data/digest.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }),
      fetch("data/gita.json").then(function (r) { return r.json(); }).catch(function () { return null; }),
      Promise.all(["dsa", "sd"].map(function (t) {
        return fetch("data/study/" + t + ".json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
      })).then(function (a) { return { dsa: a[0], sd: a[1] }; }).catch(function () { return null; })
    ]).then(function (res) {
      DATA = res[0]; GITA = res[1]; STUDY = res[2];
      DATA.games.shuffle = DATA.games.shuffle.slice(0, 2);  // two words a day, even from older builds
      // "New since your last visit": compare with the previous day's visit, not the last page load.
      var d = today();
      if (S.visitDay !== d) { S.lastVisit = S.visitStamp || null; S.visitDay = d; }
      S.visitStamp = new Date().toISOString();
      save();
      var errs = DATA.sources.filter(function (s) { return s.error; }).map(function (s) { return s.name; });
      $("#buildNote").textContent = "Updated " + ago(DATA.generated_at) +
        (DATA.model ? " · Summaries by Claude" : " · Excerpts (no AI summaries this run)") +
        (errs.length ? " · Couldn't reach " + errs.join(", ") + " today" : "");
      route();
    }).catch(function () {
      app.innerHTML = '<div class="sketch card empty" style="margin-top:2rem"><p class="big">The digest didn\'t load</p><p class="muted">Try refreshing in a minute.</p></div>';
    });
  }
  window.addEventListener("hashchange", function () { route(); app.focus({ preventScroll: true }); window.scrollTo(0, 0); });
  start();
})();
