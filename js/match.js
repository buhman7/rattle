/**
 * RATTLE - "did you mean" matching.
 *
 * Kept separate from game.js because the threshold is the only genuinely
 * fiddly tuning decision in the whole game, and it deserves a file where the
 * reasoning is visible rather than buried in the run loop.
 *
 * WHY NOT JUST LEVENSHTEIN
 * People mistype adjacent keys, and adjacent keys are often transposed:
 * "alylewy" is far more common than "alylwy". Plain Levenshtein charges 2
 * edits for a transposition; Damerau charges 1, which is what the player
 * meant. That single change is the difference between a suggestion landing
 * and the player giving up.
 *
 * THE THRESHOLD
 * Edit distance alone is meaningless without the word length - distance 1
 * from "cat" is "car", a different answer. So the allowance scales with
 * length and short answers are held to an exact match:
 *
 *   len <  5   exact match only          (no suggestions)
 *   len 5-8    1 edit
 *   len 9-12   2 edits
 *   len 13+    3 edits
 */
(function (global) {
  'use strict';

  var MIN_LEN = 5; // below this, only an exact match is accepted
  var MAX_EDITS = 3;

  /**
   * Optimal String Alignment distance: Levenshtein plus one transposition.
   * OSA is not full Damerau - it will not find overlapping transpositions -
   * but those need two swaps to reach and never occur from typing. Costs a
   * fraction of full Damerau and is indistinguishable at these lengths.
   */
  function distance(a, b) {
    var m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    // cheap rejection before allocating
    var span = Math.abs(m - n);
    if (span > MAX_EDITS) return MAX_EDITS + 1;

    // Only three rows are ever live: i-2 (for transposition), i-1 and i.
    var im2 = null, im1 = new Array(n + 1), row = new Array(n + 1);
    for (var j = 0; j <= n; j++) im1[j] = j;

    for (var i = 1; i <= m; i++) {
      row[0] = i;
      for (var k = 1; k <= n; k++) {
        var cost = a.charAt(i - 1) === b.charAt(k - 1) ? 0 : 1;
        var v = Math.min(im1[k] + 1, row[k - 1] + 1, im1[k - 1] + cost);
        if (i > 1 && k > 1 &&
            a.charAt(i - 1) === b.charAt(k - 2) &&
            a.charAt(i - 2) === b.charAt(k - 1)) {
          var t = im2[k - 2] + 1;
          if (t < v) v = t;
        }
        row[k] = v;
      }
      im2 = im1; im1 = row; row = new Array(n + 1);
    }
    return im1[n];
  }

  function allowance(len) {
    if (len < MIN_LEN) return 0;
    if (len < 9) return 1;
    if (len < 13) return 2;
    return MAX_EDITS;
  }

  /**
   * Closest accepted answer to what the player typed.
   *
   *   pool  [{ show: 'alleyway', forms: ['alleyway','alley way'] }]
   *   ->    { show, forms, typed, distance }  or null
   *
   * Every form of every answer is tried, so a typo of an ALIAS still finds
   * the canonical answer. Ties break toward the shorter candidate, which is
   * almost always the more common spelling.
   */
  function nearest(typed, pool) {
    if (!typed) return null;

    // Exact match is checked FIRST and unconditionally. The length floor below
    // exists to stop "car" snapping to "cat"; it must never stop "cat" matching
    // "cat", or every three-letter answer in the game becomes unmatchable.
    for (var e = 0; e < pool.length; e++) {
      for (var g = 0; g < pool[e].forms.length; g++) {
        if (pool[e].forms[g] === typed) {
          return { show: pool[e].show, forms: pool[e].forms, tier: pool[e].tier,
                   pts: pool[e].pts, typed: typed, distance: 0 };
        }
      }
    }

    var len = typed.length;
    var max = allowance(len);
    if (max === 0) return null;

    var best = null;
    for (var i = 0; i < pool.length; i++) {
      var entry = pool[i];
      for (var f = 0; f < entry.forms.length; f++) {
        var form = entry.forms[f];
        var d = distance(typed, form);
        if (d > max) continue;
        if (!best || d < best.distance ||
            (d === best.distance && form.length < best.form.length)) {
          best = { show: entry.show, forms: entry.forms, tier: entry.tier,
                   pts: entry.pts, typed: typed, distance: d, form: form };
        }
      }
    }
    return best;
  }

  global.Match = {
    distance: distance,
    allowance: allowance,
    nearest: nearest,
    MIN_LEN: MIN_LEN,
    MAX_EDITS: MAX_EDITS
  };
}(typeof window !== 'undefined' ? window : this));
