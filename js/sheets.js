/**
 * RATTLE - fetch and parse answers/<date>.txt
 *
 * This is the browser half of the answer sheet format defined in
 * tools/sheet.py. The two parsers MUST agree on what a sheet means, or an
 * author fills a file in, the tool says it is fine, and the game silently
 * drops a tier. If you change the grammar, change both, and check the
 * cross-language fixtures in _dev/test_sheets.py.
 *
 * GRAMMAR (identical in Python and JS)
 *
 * SECTION 1 - the questions, in descending order:
 *   Q1|  text       question 1                  exactly 7, numbered 1..7
 *   ...
 *   Q7|  text       question 7
 *
 * SECTION 2 - the answers, seven blocks pairing with Q1..Q7 BY ORDER:
 *   CRUMB           rarity heading, opens a block
 *   <indented>      an answer in the current rarity block
 *
 * There is no `H|` hint line any more and no `canonical=alias,alias` form:
 * js/match.js already tolerates misspellings with Damerau-Levenshtein against
 * a length-scaled budget (<5 chars exact-only, 5-8 one edit, 9-12 two, 13+
 * three), so an alias list is a weaker duplicate of that and just becomes a
 * second thing to keep in step. An `=` in an answer is an error.
 *
 * NOTHING IS CAPPED. A rarity block may hold 2 answers or 200. The only hard
 * rule, enforced by the tool rather than here, is that The Giant Rat holds one.
 */
(function (global) {
  'use strict';

  // The ladder, and the only place points are defined. The sheet template in
  // tools/sheet.py repeats the numbers in a comment for the author's benefit;
  // this array is what scoring actually reads, so a re-tune is one edit here.
  // The how-to table reads it too - it used to read PACK.tiers, which meant the
  // prose could quietly disagree with the scoring.
  var RARITY = [
    { name: 'Street Rat',    pts: 10,  blurb: 'The answer everyone blurts out.' },
    { name: 'House Mouse',   pts: 15,  blurb: 'Sounds obscure. Everyone reached for it.' },
    { name: 'Jerry',         pts: 30,  blurb: 'A solid, well known answer.' },
    { name: 'Fat Rat',       pts: 60,  blurb: 'Genuinely uncommon. A good pull.' },
    { name: 'Pizza Rat',     pts: 85,  blurb: 'True obscurity. Few players go this deep.' },
    { name: 'The Giant Rat', pts: 100, blurb: 'One answer per prompt. The crown jewel.' }
  ];
  var POINTS_TO_METRES = 10;
  var QUESTIONS = 7;   // must match QUESTIONS_PER_SHEET in tools/sheet.py

  /** 1-based slot of a rarity name, for the li.t1..t6 colours. 0 if unknown. */
  function rarityIndex(name) {
    for (var i = 0; i < RARITY.length; i++) if (RARITY[i].name === name) return i + 1;
    return 0;
  }

  // Must match norm() in game.js and norm() in tools/sheet.py.
  function norm(s) {
    return String(s).toLowerCase()
      .replace(/[\u2019']/g, '')
      .replace(/[^a-z0-9 ]+/g, ' ')
      .replace(/\b(a|an|the|some|of)\b/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }

  // Headings match case-insensitively, so a sheet may say "pizza rat" or
  // "PIZZA RAT"; the name in RARITY is what the player is shown.
  function rarityByName(upper) {
    for (var i = 0; i < RARITY.length; i++) {
      if (RARITY[i].name.toUpperCase() === upper) return RARITY[i];
    }
    return null;
  }

  var QNUM = /^Q(\d+)\s*\|(.*)$/;

  /**
   * Parse sheet text. Never throws - a malformed sheet comes back with
   * .errors filled and whatever was salvageable parsed.
   *
   * The Qn| lines build `qs` in order; the rarity headings build `blocks` in
   * order; the two lists are zipped at the end, so block 1 belongs to Q1
   * whether or not anything was typed into it. That is why the old "drop the
   * blank placeholder questions" step is gone: dropping them would shift every
   * later question up a zone and score it against the wrong depth band.
   */
  function parse(text) {
    var lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    var qs = [];      // from the Qn| lines
    var blocks = [];  // from the rarity headings, zipped onto qs by order
    var cur = null;   // the rarity list inside the block being filled
    var errors = [];
    var warnings = [];

    for (var i = 0; i < lines.length; i++) {
      var rawLine = lines[i];
      var line = rawLine.replace(/\s+$/, '');
      if (!line.trim() || line.replace(/^\s+/, '').charAt(0) === '#') continue;

      var indented = /^\s/.test(line);
      var t = line.replace(/^\s+|\s+$/g, '');

      var m = QNUM.exec(t);
      if (m) {
        var n = parseInt(m[1], 10);
        // Numbering is checked rather than assumed: a model filling a sheet in
        // is exactly as likely to reuse Q3 as to skip it, and a duplicate would
        // otherwise parse two questions into one slot.
        if (qs.length && n !== qs[qs.length - 1].n + 1) {
          errors.push('line ' + (i + 1) + ': question numbered ' + n + ', expected ' +
            (qs[qs.length - 1].n + 1) + ' - questions must run Q1 to Q' + QUESTIONS + ' in order');
        }
        // Every Qn| line is a SLOT, filled or not. A blank one is a template
        // slot waiting to be written, not a question, and is filtered out below
        // - but it still holds its place in the ladder, which is why the zone
        // comes from the slot index rather than from a position in `out`.
        qs.push({ line: i + 1, n: n, q: m[2].replace(/^\s+/, ''), zone: qs.length });
        cur = null;
        continue;
      }
      if (/^Q\s*\|/.test(t)) {
        errors.push('line ' + (i + 1) + ': "Q|" must be numbered - write Q1| ... Q' + QUESTIONS + '|');
        continue;
      }
      if (/^H\s*\|/.test(t)) {
        errors.push('line ' + (i + 1) + ': H| hints are not part of the format any more - delete the line');
        continue;
      }

      // The trailing | on a rarity heading is decoration, and this is the only
      // place a pipe is stripped: an answer may legitimately contain one.
      var head = t.replace(/\s*\|\s*$/, '');
      var r = rarityByName(head.toUpperCase());
      if (r) {
        if (cur === null || r.name === RARITY[0].name) {
          // Worth flagging only when a block OPENS on something other than the
          // first rarity. This used to test `cur !== null`, which is the exact
          // opposite: SECTION 2 holds one block per question and every one of
          // them legitimately opens on Street Rat, so the warning fired on all
          // six blocks after Q1 of every correctly-formatted sheet, and stayed
          // silent on the one case it was describing.
          if (r.name !== RARITY[0].name) {
            warnings.push('line ' + (i + 1) + ': answer block starts with ' + r.name +
              ', not ' + RARITY[0].name);
          }
          // Remember which Qn| line opened this block, so an error inside it
          // can point at the question rather than at the answer.
          var opener = qs.length ? qs[qs.length - 1] : null;
          blocks.push({ r: {}, line: opener ? opener.line : i + 1,
                        n: opener ? opener.n : 0 });
          for (var k = 0; k < RARITY.length; k++) {
            blocks[blocks.length - 1].r[RARITY[k].name] = [];
          }
        }
        cur = blocks[blocks.length - 1].r[r.name];
        continue;
      }

      // anything else is an answer
      if (!blocks.length) { errors.push('line ' + (i + 1) + ': answer "' + t + '" before any rarity heading'); continue; }
      if (cur === null) { errors.push('line ' + (i + 1) + ': answer "' + t + '" with no rarity above it'); continue; }
      if (!indented) {
        errors.push('line ' + (i + 1) + ': answer "' + t + '" is not indented'
          + ' - indent it under its rarity');
        continue;
      }
      if (t.indexOf('=') >= 0) {
        errors.push('line ' + (i + 1) + ': "' + t + '" uses the old alias form. Aliases are gone - the game autocorrects misspellings, so just write the answer');
        continue;
      }
      cur.push(t);
    }

    if (blocks.length && blocks.length !== qs.length) {
      errors.push(qs.length + ' questions but ' + blocks.length +
        ' answer blocks - every question needs its own block of six rarity headings');
    }

    // Seven questions is the contract with the title screen and the depth math.
    // Reported, not enforced: a sheet of the wrong length still parses, and the
    // tool's --strict is where it becomes a hard failure.
    if (qs.length && qs.length !== QUESTIONS) {
      warnings.push(qs.length + ' questions, expected ' + QUESTIONS);
    }

    var out = [];
    for (var j = 0; j < qs.length; j++) {
      var q = qs[j];
      // The zone is the slot's position among ALL seven slots, never its
      // position among the playable ones, or one blank question near the top
      // would drag every later question up into a shallower zone.
      q.zone = j;

      var b = blocks[j];
      var filled = 0;
      if (b) {
        for (var rk = 0; rk < RARITY.length; rk++) {
          filled += b.r[RARITY[rk].name].length;
        }
      }
      if (!q.q && !filled) continue;   // an unfilled template slot
      if (!q.q) {
        errors.push('line ' + b.line + ': Q' + q.n +
          '| is blank but has answers under it - write the question');
        continue;
      }

      q.tiers = RARITY.map(function (rr) {
        var list = (blocks[j] && blocks[j].r[rr.name]) || [];
        return {
          name: rr.name, pts: rr.pts,
          answers: list.map(function (a) {
            return { show: a, forms: [a], tier: rr.name, pts: rr.pts };
          })
        };
      });
      out.push(q);
    }

    return { questions: out, errors: errors, warnings: warnings,
             rawCount: qs.length };
  }
  // The last tier in RARITY is the single-slot crown. tools/sheet.py refuses a
  // sheet with more than one, but that tool is author-side and a sheet can be
  // hand-edited or generated elsewhere, so clamp here too: a stray second king
  // must not quietly become two crowns, and must not brick the whole day.
  var KING = RARITY[RARITY.length - 1].name;

  function clampKings(question) {
    question.tiers.forEach(function (tier) {
      if (tier.name === KING && tier.answers.length > 1) {
        tier.answers = tier.answers.slice(0, 1);
      }
    });
    return question;
  }

  /** Flatten a question into the pool the fuzzy matcher searches. */
  function poolFor(question) {
    var pool = [];
    question.tiers.forEach(function (tier) {
      tier.answers.forEach(function (a) {
        pool.push({ show: a.show, forms: a.forms, tier: tier.name, pts: tier.pts });
      });
    });
    return pool;
  }

  function urlFor(dateKey) {
    return 'answers/' + dateKey + '.txt';
  }

  /**
   * Load one day's sheet.
   * Always resolves - a missing or broken sheet is a normal outcome, not an
   * exception, because the game has to explain it rather than crash on it.
   *
   * -> { ok, questions, errors, count, kind, detail }
   *    kind is null | 'empty' | 'missing' | 'offline' | 'parse'
   */
  function load(dateKey) {
    var url = urlFor(dateKey);
    return fetch(url, { cache: 'no-cache' }).then(function (res) {
      if (!res.ok) {
        return {
          ok: false, questions: [], errors: [], count: 0,
          kind: res.status === 404 ? 'missing' : 'http',
          detail: res.status + ' ' + res.statusText
        };
      }
      return res.text();
    }).then(function (sheet) {
      if (!sheet) throw { kind: 'empty', detail: 'file is empty' };
      var parsed = parse(sheet);
      if (parsed.errors.length) {
        return {
          ok: false, questions: parsed.questions, errors: parsed.errors,
          count: 0, kind: 'parse', detail: parsed.errors[0]
        };
      }
      // Every question must have text before the sheet is playable. The depth
      // ladder is positional - question 4 is played in zone 4 - so refusing a
      // half-written sheet beats dropping the blanks and quietly moving every
      // later question up a zone.
      var blank = [];
      parsed.questions.forEach(function (q, idx) { if (!q.q) blank.push(idx + 1); });
      if (blank.length) {
        return {
          ok: false, questions: parsed.questions, errors: [], count: 0,
          kind: 'incomplete',
          detail: 'question ' + blank.join(', ') + ' has no text yet'
        };
      }

      var total = 0;
      parsed.questions.forEach(function (q) {
        clampKings(q);
        q.pool = poolFor(q);
        q.tiers.forEach(function (t) { total += t.answers.length; });
      });
      if (!total) {
        return {
          ok: false, questions: parsed.questions, errors: [],
          count: 0, kind: 'empty', detail: 'no answers on this sheet yet'
        };
      }
      return { ok: true, questions: parsed.questions, errors: [], count: total, kind: null };
    }, function (err) {
      // fetch rejects outright on file:// and on a dead network
      return {
        ok: false, questions: [], errors: [], count: 0, kind: 'offline',
        detail: (err && err.message) || 'could not load the sheet'
      };
    });
  }

  global.Sheets = {
    load: load,
    QUESTIONS: QUESTIONS,
    parse: parse,
    poolFor: poolFor,
    clampKings: clampKings,
    norm: norm,
    urlFor: urlFor,
    rarityIndex: rarityIndex,
    RARITY: RARITY,
    POINTS_TO_METRES: POINTS_TO_METRES
  };
}(typeof window !== 'undefined' ? window : this));
