/* Rattle - game flow, scoring, daily lock and the hall. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var SECONDS = 25;
  var POINTS_TO_METRES = 10;

  // ------------------------------------------------------------------ store
  var KEY = 'rattle.v1';
  // Players who dug under the old name kept their hall in 'ratillion.v1'.
  // Adopt it once instead of wiping everyone's history on the rename.
  var OLD_KEY = 'ratillion.v1';
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function load() {
    var raw = lsGet(KEY);
    if (!raw) {
      var old = lsGet(OLD_KEY);
      if (old) { lsSet(KEY, old); raw = old; }
    }
    try { return JSON.parse(raw) || { days: {} }; }
    catch (e) { return { days: {} }; }
  }
  function save(db) {
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {}
  }
  var db = load();
  if (!db.days) db.days = {};

  // The game day is UTC, never local time: everyone on earth gets the same
  // seven prompts on the same day, and the shaft resets at 00:00 UTC.
  // `now` is injectable so the test harness can pin the clock.
  function todayKey(now) {
    return new Date(now === undefined ? Date.now() : now).toISOString().slice(0, 10);
  }

  // ------------------------------------------------------------- the sheet
  //
  // Questions no longer live in code. Each day is answers/<date>.txt, fetched
  // at the moment the dig starts. That makes a new day a plain text file in a
  // folder rather than a change to this file, and it keeps GitHub Pages
  // server-free: the browser asks for one static file and gets it.

  // Each case tells the player what to DO about it, not just that it failed.
  // 'offline' exists because fetch() is blocked on file:// - the single most
  // likely way someone runs this and sees nothing, so it gets an explanation
  // that names the cause instead of a generic "couldn't load".
  var SHEET_NOTES = {
    missing: {
      t: 'No sheet for this date yet',
      b: 'Nobody has published answers for this date. Ask the author to fill in answers/<date>.txt, or come back tomorrow.'
    },
    empty: {
      t: 'Nothing to dig through yet',
      b: 'This sheet has no answers on it. The rarities are there but every block is empty, so there is nothing to score against.'
    },
    parse: {
      t: 'That answer sheet is malformed',
      b: ''
    },
    incomplete: {
      t: 'This answer sheet is only half written',
      b: 'Every one of the seven questions needs its text before a dig can start. The depth ladder is positional, so skipping a blank would move every later question into the wrong zone.'
    },
    offline: {
      t: 'Could not reach the answer sheet',
      b: 'Rattle fetches answers/<date>.txt when a dig starts, so it needs to be served over http rather than opened as a file. Run a local server, or load the published site.'
    },
    http: {
      t: 'The answer sheet would not load',
      b: 'The server answered with an error instead of a sheet. Try again in a moment.'
    }
  };

  function showSheetNote(kind, detail) {
    var n = SHEET_NOTES[kind] || SHEET_NOTES.http;
    $('sheet-note-title').textContent = n.t;
    // detail carries the specific failure when there is one - which line broke
    // the parse, which questions are still blank. Anything else gets the
    // generic wording, which is written for a player, not an author.
    var body = n.b;
    if (kind === 'parse') {
      body = 'First problem: ' + (detail || 'unknown') +
             '. Compare answers/<date>.txt against the template in tools/sheet.py.';
    } else if (kind === 'incomplete' && detail) {
      body = detail.charAt(0).toUpperCase() + detail.slice(1) +
             '. Every one of the seven questions needs its text before a dig can start.';
    }
    $('sheet-note-body').textContent = body;
    // The prompt box is hidden rather than left showing an empty question: a
    // blank prompt with a dead timer underneath it reads as a bug in the game.
    $('prompt-box').classList.add('hidden');
    show('dig');
    $('sheet-note').classList.remove('hidden');
    $('sheet-note-retry').focus();
  }

  function hideSheetNote() {
    $('sheet-note').classList.add('hidden');
    $('prompt-box').classList.remove('hidden');
  }

  // ------------------------------------------------------------- matching
  function norm(s) {
    return String(s).toLowerCase()
      .replace(/[’']/g, '')
      .replace(/[^a-z0-9 ]+/g, ' ')
      .replace(/\b(a|an|the|some|of)\b/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }

  /**
   * Match what the player typed against the question's answer pool.
   *
   * Returns null, or { show, tier, pts, corrected }. `corrected` is true when
   * the answer was reached through a fuzzy match rather than typed exactly,
   * which is what the "did you mean" line is for - the player should be able
   * to see that the game read "alletway" as "alleyway" and not silently agree.
   */
  function score(text, question) {
    var typed = String(text).trim().toLowerCase();
    if (!typed) return null;
    var m = Match.nearest(typed, question.pool);
    if (!m) return null;
    return {
      show: m.show,
      tier: m.tier,                        // rarity NAME, for feedback text
      ti: Sheets.rarityIndex(m.tier),      // 1-based slot, for colours and sfx
      pts: m.pts,
      corrected: m.distance > 0,           // reached by fuzzy match, not typed exactly
      typed: typed
    };
  }

  /** The live question's answer pool, for the suggestion line. */
  function currentPool() {
    return run && run.questions[run.i] ? run.questions[run.i].pool : [];
  }

  // The live "did you mean" offer, or null. Kept in a variable rather than read
  // back out of the DOM so submit() never has to re-run the search.
  var pending = null;

  function clearSuggest() {
    pending = null;
    var el = $('suggest');
    if (el) el.hidden = true;
  }

  /** Recompute the offer as the player types. Called on every keystroke. */
  function updateSuggest() {
    var el = $('suggest');
    var typed = $('answer').value.trim().toLowerCase();
    pending = null;
    if (!typed || !run || run.over || !currentPool().length) { el.hidden = true; return; }
    var m = Match.nearest(typed, currentPool());
    // distance 0 means they typed a real answer exactly. Offering a correction
    // for a correct answer would be noise on every single hit.
    if (m && m.distance > 0) {
      pending = m;
      $('suggest-word').textContent = m.show;
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }

  // ------------------------------------------------------------------ bands
  var BANDS = [
    [450, 'The Giant Rat', 'Absurd. You are the reason there is a hall.'],
    [351, 'Pizza Rat', 'Seriously deep dig.'],
    [251, 'Fat Rat', 'Below the waterline. Nice.'],
    [151, 'Jerry', 'Swimming with the school.'],
    [0, 'Street Rat', 'Plenty of shaft left down there.']
  ];
  function band(pts) {
    for (var i = 0; i < BANDS.length; i++) if (pts >= BANDS[i][0]) return BANDS[i];
    return BANDS[BANDS.length - 1];
  }

  // -------------------------------------------------------------- screens
  var screens = {
    title: $('scr-title'), dig: $('scr-dig'), results: $('scr-results'),
    hall: $('scr-hall'), how: $('scr-how')
  };
  var current = 'title';
  function show(name) {
    Object.keys(screens).forEach(function (k) { screens[k].classList.add('hidden'); });
    screens[name].classList.remove('hidden');
    current = name;
    window.scrollTo(0, 0);
  }

  function route() {
    var h = location.hash.replace('#', '');
    if (h === 'hall') { renderHall(); show('hall'); }
    else if (h === 'how') { renderHow(); show('how'); }
    else show('title');
  }
  window.addEventListener('hashchange', route);

  // ------------------------------------------------------------------ title
  var titleDraw = Render.titleArt($('title-art'));
  var lastT = 0;
  function titleLoop(t) {
    if (current === 'title') titleDraw(t, Math.min(48, t - lastT));
    lastT = t;
    requestAnimationFrame(titleLoop);
  }

  function refreshTitleLine() {
    var key = todayKey();
    var runs = db.days[key] || [];
    var el = $('today-line');
    if (runs.length) {
      var best = runs.slice().sort(function (a, b) { return b.depth - a.depth; })[0];
      el.textContent = 'Today on this device: ' + runs.length + (runs.length === 1 ? ' dig' : ' digs') +
        '. Deepest so far — ' + best.name + ' at ' + best.depth + ' m.';
    } else {
      el.textContent = 'No dig logged today yet. One scored run a day.';
    }
  }

  // ------------------------------------------------------------------- dig
  var shaft = new Render.Shaft($('shaft'));
  var run = null;
  var rafId = 0;

  // A username is required. The shared board keys every score on the name, so
  // an anonymous run could not be told apart from anyone else's and would
  // silently overwrite a real player. The Worker rejects an empty name too,
  // so this is checked here first and never falls back to a placeholder.
  // Mirrors cleanName() in server/src/worker.js: strip control characters,
  // collapse whitespace, cap at 18 code points. Returns '' if unusable.
  function cleanName(s) {
    if (typeof s !== 'string') return '';
    var n = s.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
    var chars = Array.from(n);
    if (chars.length > 18) n = chars.slice(0, 18).join('');
    return n;
  }

  function nameError(msg) {
    var el = $('who-err');
    el.textContent = msg;
    el.hidden = false;
    var inp = $('who');
    inp.setAttribute('aria-invalid', 'true');
    inp.focus();
  }
  function nameCleared() {
    var el = $('who-err');
    el.textContent = '';
    el.hidden = true;
    $('who').removeAttribute('aria-invalid');
  }

  // Advisory message for a name that is already on the board. Deliberately does
  // NOT focus the input: this fires while the player is still typing, and
  // yanking focus away mid-word would make the field unusable.
  function nameWarn(msg) {
    var el = $('who-err');
    el.textContent = msg;
    el.hidden = false;
    $('who').setAttribute('aria-invalid', 'true');
  }

  // Lowercased name the board told us is taken, or '' when unknown/free.
  // Kept separate from the input value so a stale check can never block a
  // different name the player types afterwards.
  var takenName = '';
  var takenTimer = 0;

  // Ask the shared board whether this name has already gone down today.
  // Runs only when an API is configured; a failure to ask is NOT treated as
  // "free", it just leaves takenName empty and lets POST /score decide.
  function checkNameTaken(raw) {
    if (takenTimer) { clearTimeout(takenTimer); takenTimer = 0; }
    var name = cleanName(raw);
    if (!sharedOn() || !name) { takenName = ''; return; }
    var k = name.toLowerCase();
    takenTimer = setTimeout(function () {
      takenTimer = 0;
      Net.nameTaken(todayKey(), name).then(function (taken) {
        // Ignore the answer if the player has typed something else meanwhile.
        if (cleanName($('who').value).toLowerCase() !== k) return;
        takenName = taken ? k : '';
        if (taken) nameWarn('\u201c' + name + '\u201d is already on today\u2019s board - one name per day. Pick another.');
        else nameCleared();
      });
    }, 350);
  }

  var START_LABEL = 'Scurry into the depths below';
  var sheetBusy = false;

  // While a sheet is in flight the button is disabled and relabelled. Without
  // the disable a fast double-tap would fire two digs off one sheet load and
  // the second would overwrite run mid-question.
  function setBusy(on) {
    sheetBusy = on;
    // $ rather than document.querySelector: every other lookup in this file
    // goes through it, and the quickjs test stub only implements getElementById.
    var btn = $('btn-start');
    if (!btn) return;
    btn.disabled = on;
    btn.textContent = on ? 'Finding the shaft…' : START_LABEL;
  }

  function startDig(practice) {
    // Prefer what is typed; fall back to the last name saved on this device.
    var name = cleanName($('who').value) || cleanName(db.name);
    if (!name) {
      nameError('Put in a username first - the board needs to know who went down.');
      return;
    }
    nameCleared();
    $('who').value = name; // store the cleaned form, not the raw keystrokes
    db.name = name; save(db);
    if (sheetBusy) return;

    hideSheetNote();
    setBusy(true);
    var key = todayKey();
    Sheets.load(key).then(function (sheet) {
      setBusy(false);
      if (!sheet.ok) { showSheetNote(sheet.kind, sheet.detail); return; }
      beginRun(name, key, sheet, practice);
    }, function (err) {
      // Sheets.load resolves for every failure it knows about, so this branch
      // only fires on a genuine surprise. It exists so the button can never be
      // left stuck in its disabled state.
      setBusy(false);
      showSheetNote('offline', err && err.message);
    });
  }

  function beginRun(name, key, sheet, practice) {
    run = {
      name: name, practice: !!practice, key: key,
      questions: sheet.questions, i: 0, pts: 0, depth: 0,
      answers: [], crowned: false, t0: 0, timeLeft: SECONDS, over: false, logged: false
    };
    shaft.reset();
    // lastZone is module-level: without this reset a second dig that starts in
    // the zone the previous one ended in would skip the zone banner and leave
    // the old zone name showing in the HUD.
    lastZone = -1;
    $('depth').textContent = '0';
    $('score').textContent = '0 pts';
    $('answer-list').innerHTML = '';
    show('dig');
    hideSheetNote();
    clearSuggest();
    SFX.ambience(true, 0);
    SFX.skitter();
    nextPrompt();
    if (!rafId) rafId = requestAnimationFrame(loop);
  }

  function zoneAt(depth) {
    var z = PACK.zones[0];
    for (var i = 0; i < PACK.zones.length; i++) if (depth >= PACK.zones[i].depth) z = PACK.zones[i];
    return z;
  }

  var lastZone = -1;
  var bannerTimer = 0;
  function nextPrompt() {
    var p = run.questions[run.i];
    if (!p) return finish();
    run.t0 = performance.now();
    run.timeLeft = SECONDS;
    tickAt = -1;   // the 5-second tick bell belongs to this prompt, not the last
    $('prompt-text').textContent = p.q;
    $('answer').value = '';
    clearSuggest();   // a stale offer from the last question would submit the wrong word
    $('feedback').textContent = '';
    $('feedback').className = 'feedback';
    $('prompt-count').textContent = (run.i + 1) + ' / ' + run.questions.length;
    var tf0 = $('timer-fill');
    tf0.style.width = '100%';
    tf0.className = 'timer-fill';
    var z = zoneAt(run.depth);
    if (z.id !== lastZone) {
      lastZone = z.id;
      var b = $('zone-banner');
      b.textContent = z.name;
      b.classList.remove('show');
      void b.offsetWidth;
      b.classList.add('show');
      clearTimeout(bannerTimer);
      bannerTimer = setTimeout(function () { b.classList.remove('show'); }, 1700);
      $('zone-name').textContent = z.name;
    }
    $('answer').focus();
  }

  // tierNum drives the li.t1..li.t6 / li.miss colours in style.css
  function addAnswerLine(text, tierName, pts, tierNum) {
    var li = document.createElement('li');
    li.className = tierNum ? 't' + tierNum : 'miss';
    li.innerHTML = '<span class="q"></span><span class="tier"></span><span class="pts"></span>';
    li.querySelector('.q').textContent = text;
    li.querySelector('.tier').textContent = tierName;
    li.querySelector('.pts').textContent = pts ? '+' + pts : '0';
    $('answer-list').appendChild(li);
  }

  function submitAnswer(ev) {
    if (ev) ev.preventDefault();
    if (!run || run.over) return;
    var q = run.questions[run.i];
    if (!q) return;
    var raw = $('answer').value.trim();
    if (!raw) return;

    // Enter on a live suggestion accepts it - that is what the ↵ badge on the
    // pill promises, so the input is rewritten rather than quietly rescored.
    if (pending) {
      raw = pending.show;
      $('answer').value = raw;
      clearSuggest();
    }

    var hit = score(raw, q);
    var tierName = 'Missed', tierNum = 0, pts = 0;
    var fb = $('feedback');

    if (hit) {
      tierNum = hit.ti;          // 1-based slot; drives li.t1..t6 and the chime
      tierName = hit.tier;
      pts = hit.pts;
      var isKing = tierNum === Sheets.RARITY.length;
      run.pts += pts;
      run.depth += pts * POINTS_TO_METRES;
      if (isKing) { run.crowned = true; SFX.king(); shaft.burst('gem'); }
      else { SFX.chime(tierNum); shaft.burst('hit'); }
      // A corrected answer says so out loud. Scoring "alletway" as "alleyway"
      // without comment leaves the player unsure whether it counted at all.
      var fixed = hit.corrected ? ' - counted as "' + hit.show + '"' : '';
      fb.textContent = isKing
        ? 'THE GIANT RAT. "' + hit.show + '" — the one and only.'
        : tierName + ' — "' + hit.show + '" for ' + pts + ' pts' + fixed + '.';
      fb.className = 'feedback hit' + (isKing ? ' king' : '');
      run.answers[run.i] = {
        text: raw, tier: tierNum, tierName: tierName, pts: pts,
        matched: hit.show, corrected: !!hit.corrected
      };
      addAnswerLine('"' + raw + '"', tierName, pts, tierNum);
    } else {
      SFX.wrong(); shaft.burst('miss');
      fb.textContent = 'Not on the list. Nothing for "' + raw + '".';
      fb.className = 'feedback miss';
      run.answers[run.i] = { text: raw, tier: 0, tierName: 'Not on the list', pts: 0, matched: '' };
      addAnswerLine('"' + raw + '"', 'Not on the list', 0, 0);
    }

    shaft.setDepth(run.depth);
    $('depth').textContent = String(Math.round(run.depth));
    $('score').textContent = run.pts + ' pts';
    SFX.ambienceDepth(run.depth / 7000);

    run.i++;
    run.over = true;
    setTimeout(function () { run.over = false; nextPrompt(); }, 1250);
  }

  function timeout() {
    if (!run || run.over) return;
    SFX.wrong();
    $('feedback').textContent = 'Out of time. Nothing for that one.';
    $('feedback').className = 'feedback miss';
    run.answers[run.i] = { text: '', tier: 0, tierName: 'Missed', pts: 0, matched: '' };
    addAnswerLine('(ran out of time)', 'Missed', 0, 0);
    run.i++;
    run.over = true;
    setTimeout(function () { run.over = false; nextPrompt(); }, 1250);
  }

  var tickAt = -1;
  var loopPrev = 0;
  function loop(t) {
    rafId = requestAnimationFrame(loop);
    // dt must be measured against the previous frame, not against t itself
    var dt = loopPrev ? Math.min(50, t - loopPrev) : 0;
    loopPrev = t;
    shaft.step(dt, t);
    if (current === 'dig' && run && !run.over) {
      var left = SECONDS - (t - run.t0) / 1000;
      run.timeLeft = Math.max(0, left);
      var pct = run.timeLeft / SECONDS * 100;
      var tf = $('timer-fill');
      tf.style.width = pct + '%';
      tf.className = 'timer-fill' + (pct < 20 ? ' crit' : pct < 45 ? ' warn' : '');
      var s = Math.ceil(run.timeLeft);
      if (s <= 5 && s !== tickAt && s > 0) { tickAt = s; SFX.tick(s <= 3); }
      if (run.timeLeft <= 0) { tickAt = -1; timeout(); }
    }
    shaft.draw(t);
  }

  // --------------------------------------------------------------- results
  // One-shot: nextPrompt() calls this when the prompts run out, and the timer
  // can reach the same place. Without the latch a second entry would log the
  // same dig twice locally and post it to the shared board twice.
  function finish() {
    if (!run || run.logged) return;
    run.logged = true;
    var pts = run.pts, depth = Math.round(run.depth);
    var b = band(pts);
    $('res-band').textContent = b[1];
    $('res-depth').textContent = String(depth);
    $('res-verdict').textContent = b[2];
    var list = $('res-list');
    list.innerHTML = '';
    run.questions.forEach(function (p, i) {
      var a = run.answers[i];
      var li = document.createElement('li');
      li.className = a && a.tier ? 't' + a.tier : 'miss';
      var q = document.createElement('span'); q.className = 'q'; q.textContent = p.q;
      var t = document.createElement('span'); t.className = 'tier';
      t.textContent = a ? (a.tierName + (a.matched ? ' — ' + a.matched : '')) : 'Missed';
      var v = document.createElement('span'); v.className = 'pts';
      v.textContent = a && a.pts ? '+' + a.pts : '0';
      li.appendChild(q); li.appendChild(t); li.appendChild(v);
      list.appendChild(li);
    });
    Render.resultsArt($('res-art'))(depth, run.crowned);

    var lockEl = $('res-lock');
    var sharedEl = $('res-shared');
    if (!run.practice) {
      var arr = db.days[run.key] = db.days[run.key] || [];
      arr.push({ name: run.name, depth: depth, pts: pts, crowned: run.crowned, ts: Date.now() });
      save(db);
      var best = arr.slice().sort(function (x, y) { return y.depth - x.depth; })[0];
      lockEl.textContent = best.name === run.name && best.depth === depth
        ? 'Logged. You are the deepest on this device today.'
        : 'Logged. ' + best.name + ' is still the deepest today at ' + best.depth + ' m.';
      publishScore(run, depth, sharedEl);
    } else {
      lockEl.textContent = 'Practice dig — not logged.';
      sharedEl.textContent = '';
    }
    show('results');
    SFX.ambience(false);
    if (run.crowned) SFX.king();
  }

  // ------------------------------------------------------- shared board bits
  // The shared board is optional: with no API configured (config.js) every
  // Net call is a no-op and the game stays exactly as local as it was.
  function sharedOn() {
    return !!(window.Net && Net.enabled());
  }

  function publishScore(run, depth, el) {
    if (!sharedOn()) { el.textContent = ''; return; }
    // We already know the board refused this name, so do not spend a round
    // trip being told the same thing again.
    if (takenName && run.name.toLowerCase() === takenName) {
      el.textContent = 'Shared board: “' + run.name + '” is already on today\u2019s board - '
        + 'one name per day, so it was not overwritten. Your dig is safe on this device.';
      return;
    }
    el.textContent = 'Sending your dig to the shared board…';
    Net.postScore({ name: run.name, date: run.key, pts: run.pts, crowned: run.crowned })
      .then(function (r) { el.textContent = sharedVerdict(r, run.name, depth); });
  }

  function sharedVerdict(r, name, depth) {
    if (r && r.taken) {
      takenName = String(name).toLowerCase();
      return 'Shared board: ' + r.error + ' Your dig is safe on this device.';
    }
    if (!r || !r.ok) {
      // The server explains its own rejections (bad key, too many digs, bad
      // date); pass that through rather than flattening it to "unreachable".
      if (r && r.error) return 'Shared board: ' + r.error + '. Your dig is safe on this device.';
      return 'Shared board unreachable — your dig is safe on this device.';
    }
    if (r.rank === 1) return 'Shared board today: you are at the top of the shaft (#1 of ' + r.total + ').';
    // No "your earlier dig was deeper" branch here: a duplicate name is now
    // refused outright, so a successful post always displaced nobody.
    return 'Shared board today: #' + r.rank + ' of ' + r.total +
      (r.leader ? ' — ' + r.leader.name + ' is deepest at ' + r.leader.depth + ' m.' : '.');
  }

  // The whole row is crowned for the day's leader - highlighted, with the
  // title spelled out. i is the rank after sorting, so 0 is the top.
  function kingRow(r, i) {
    var row = document.createElement('div');
    row.className = 'rank' + (i === 0 ? ' winner king' : '');
    row.innerHTML = (i === 0 ? '<span class="crown">The Rat King</span>' : '')
      + '<span class="nm"></span><span class="d"></span><span class="fine tag"></span>';
    row.querySelector('.nm').textContent = (i === 0 ? '' : (i + 1) + '. ') + r.name;
    row.querySelector('.d').textContent = r.depth + ' m';
    row.querySelector('.tag').textContent = r.crowned ? 'found the Giant Rat' : '';
    if (i === 0) row.setAttribute('aria-label', 'The Rat King, today');
    return row;
  }

  function boardRow(r, i) { return kingRow(r, i); }

  // "Today, everywhere" — the shared board for the current game day.
  function renderSharedToday() {
    var box = $('hall-shared-today');
    if (!box) return;
    box.innerHTML = '';
    if (!sharedOn()) {
      box.innerHTML = '<p class="fine">Shared board not connected — scores stay on this device only. '
        + 'See README → “Shared leaderboard” to switch it on.</p>';
      return;
    }
    var h = document.createElement('h3');
    h.textContent = 'Today, everywhere — ' + todayKey();
    box.appendChild(h);
    var note = document.createElement('p');
    note.className = 'fine';
    note.textContent = 'Loading the shared board…';
    box.appendChild(note);
    Net.board(todayKey()).then(function (b) {
      note.remove();
      if (!b || !b.ok || !b.board || !b.board.length) {
        var p = document.createElement('p');
        p.className = 'fine';
        p.textContent = (!b || !b.ok)
          ? 'Shared board unreachable right now.'
          : 'No digs on the shared board yet today. Be the first.';
        box.appendChild(p);
        return;
      }
      b.board.slice(0, 10).forEach(function (r, i) { box.appendChild(boardRow(r, i)); });
    });
  }

  // "Previous days" — one line per day: who won and how deep they got.
  function renderSharedDays() {
    var box = $('hall-shared-days');
    if (!box) return;
    box.innerHTML = '';
    if (!sharedOn()) return; // not connected: the today-box already says so
    var h = document.createElement('h3');
    h.textContent = 'Previous days';
    box.appendChild(h);
    var note = document.createElement('p');
    note.className = 'fine';
    note.textContent = 'Loading…';
    box.appendChild(note);
    Net.days().then(function (d) {
      note.remove();
      var days = (d && d.ok && d.days) ? d.days : [];
      if (!days.length) {
        var p = document.createElement('p');
        p.className = 'fine';
        p.textContent = (!d || !d.ok) ? 'Shared board unreachable right now.' : 'No days on record yet.';
        box.appendChild(p);
        return;
      }
      var ul = document.createElement('ul');
      ul.className = 'days-list';
      days.forEach(function (day) {
        var li = document.createElement('li');
        li.innerHTML = '<span class="dt"></span><span class="wn"></span><span class="wd"></span>';
        li.querySelector('.dt').textContent = day.date;
        // No dig count here on purpose: /days is served from a winners-only
        // rollup (one KV read instead of 60), and the rollup is only rewritten
        // when the day's leader moves - so a dig count on it would silently
        // freeze at whatever it was when the leader last changed. Winner and
        // depth are exact; a count is not, and it is not worth a KV write per
        // dig to make it so.
        li.querySelector('.wn').textContent = day.winner
          ? (day.winner.crowned ? '👑 ' : '') + day.winner.name
          : 'no digs';
        li.querySelector('.wd').textContent = day.winner ? day.winner.depth + ' m' : '';
        ul.appendChild(li);
      });
      box.appendChild(ul);
    });
  }

  // ------------------------------------------------------------------- hall
  function renderHall() {
    renderSharedToday();
    renderSharedDays();
    var body = $('hall-body');
    var days = Object.keys(db.days).sort().reverse();
    body.innerHTML = '';
    if (!days.length) {
      body.innerHTML = '<p class="fine">No digs logged yet. Play one and it will show up here.</p>';
      return;
    }
    days.forEach(function (key) {
      var runs = db.days[key].slice().sort(function (a, b) { return b.depth - a.depth; });
      var wrap = document.createElement('div');
      wrap.className = 'day-card';
      var h = document.createElement('h3');
      h.textContent = key + '  ·  ' + runs.length + (runs.length === 1 ? ' dig' : ' digs');
      wrap.appendChild(h);
      runs.forEach(function (r, i) {
        wrap.appendChild(kingRow(r, i));
      });
      body.appendChild(wrap);
    });
  }

  // ------------------------------------------------------------- how to play
  function renderHow() {
    var el = $('how-body');
    var html = '<p>Every day the shaft serves the same seven questions, one for each depth zone. ' +
      'You get <b>' + SECONDS + ' seconds</b> per question. Answers are ranked by how obscure they are, ' +
      'so the rarer the answer the further you fall. Points are metres, ten to the point.</p>';
    html += '<h3>The rarities</h3><table class="tier-table"><tr><th>Rarity</th><th>Pts</th><th>What it means</th></tr>';
    Sheets.RARITY.forEach(function (t, i) {
      html += '<tr><td class="t' + (i + 1) + '">' + t.name + '</td><td>' + t.pts + '</td><td>' + t.blurb + '</td></tr>';
    });
    html += '</table><p class="note">The <b>Giant Rat</b> rarity holds exactly one answer per question. ' +
      'It is the only way to be crowned, and there is nothing underneath it to fall back on. ' +
      'Every other rarity takes as many answers as its sheet lists.</p>';
    html += '<h3>The zones</h3><ul class="zone-list">';
    PACK.zones.forEach(function (z) {
      html += '<li><span class="d">' + z.depth + ' m</span><span><b>' + z.name + '</b> — ' + z.flavour + '</span></li>';
    });
    html += '</ul><h3>Scoring</h3><p>' +
      'One scored dig a day is logged. Play again and the extra runs are practice, ' +
      'so the hall always shows who got the deepest that played. ' +
      (sharedOn()
        ? 'Scored digs also go to the shared board, so everyone playing today is ranked together. '
          + '<b>One name per day:</b> the first dig to claim a name keeps it until UTC midnight, so '
          + 'nobody can take your place — play again tomorrow under the same name.'
        : 'Scores are kept on this device.') + '</p>';
    html += '<h3>Under the hood</h3><p>This is a client-side game. The questions and answers are not in the ' +
      'code at all: each day is one plain text file at <code>answers/&lt;date&gt;.txt</code>, fetched the ' +
      'moment a dig starts. The shaft serves the same seven questions to everyone on the same UTC day, so a ' +
      'dig played in Tokyo and one played in London are identical. ' +
      (sharedOn()
        ? 'Scored digs are posted to a small shared board (see <code>config.js</code>), which runs as '
          + 'its own service rather than from GitHub Pages; everything else stays in your browser.'
        : 'Scores live in your browser only and nothing is uploaded — the shared board can be switched on in <code>config.js</code>.') + '</p>' +
      '<p class="note">Mistyped an answer? Rattle offers the closest one on the sheet — press ' +
      '<b>Enter</b> and it takes that instead. Because the sheet is just a text file, editing a day needs no ' +
      'code change and no rebuild.</p>';
    el.innerHTML = html;
  }

  // ------------------------------------------------------------------ wiring
  $('start-form').addEventListener('submit', function (e) {
    e.preventDefault();
    SFX.setEnabled(true);
    startDig(false);
  });
  // Clear the "username required" nag as soon as there is something usable,
  // and check the shared board for a name clash once typing pauses.
  $('who').addEventListener('input', function () {
    if (cleanName(this.value)) nameCleared();
    checkNameTaken(this.value);
  });
  $('answer-form').addEventListener('submit', submitAnswer);
  // Re-offer the closest answer on every keystroke. Cheap: the pool is a few
  // dozen short strings and the distance function rejects on length first.
  $('answer').addEventListener('input', updateSuggest);
  // The whole pill is the click target so it works on a phone. Clicking it does
  // what Enter does - accept the suggestion and send it down.
  $('suggest').addEventListener('click', function () {
    if (!pending) return;
    $('answer').value = pending.show;
    clearSuggest();
    submitAnswer();
  });
  // Retry re-attempts the fetch, so a sheet published while the player is
  // staring at the error needs a reload of the page rather than a new tab.
  $('sheet-note-retry').addEventListener('click', function () {
    hideSheetNote();
    startDig(false);
  });
  $('btn-again').addEventListener('click', function () { startDig(true); });
  $('btn-back').addEventListener('click', function () { location.hash = ''; });
  $('btn-back2').addEventListener('click', function () { location.hash = ''; });
  $('btn-wipe').addEventListener('click', function () {
    if (confirm('Clear every logged dig on this device?')) { db.days = {}; save(db); renderHall(); }
  });
  $('btn-copy').addEventListener('click', function () {
    if (!run) return;
    var lines = ['RATTLE ' + run.key, run.name + ' — ' + Math.round(run.depth) + ' m (' + run.pts + ' pts, ' + band(run.pts)[1] + ')'];
    run.questions.forEach(function (p, i) {
      var a = run.answers[i];
      lines.push(p.q + ' -> ' + (a ? a.tierName + (a.matched ? ' (' + a.matched + ')' : '') : 'missed'));
    });
    var text = lines.join('\n');
    var done = function () { $('btn-copy').textContent = 'Copied'; setTimeout(function () { $('btn-copy').textContent = 'Copy my dig'; }, 1600); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, done);
    else done();
  });

  $('who').value = db.name || '';
  refreshTitleLine();
  route();
  requestAnimationFrame(titleLoop);
})();
