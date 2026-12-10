/**
 * Rattle shared board - a tiny Cloudflare Worker backed by KV.
 *
 *   GET  /                      health check
 *   GET  /board?date=YYYY-MM-DD today's (or any day's) board, deepest first
 *   GET  /name?date=…&name=…    is this name already on that day's board? {taken}
 *   GET  /days?limit=30         recent days with their winner - the archive
 *   POST /score                 {name, date, pts, crowned}
 *                             -> 200 {ok, rank, total, leader}
 *                             -> 409 {ok:false, taken:true}  name already claimed
 *                             -> 400/403/413/429             validation, key, size, rate
 *
 * Design notes:
 *   - Every rule (validation, merging, ranking) lives in pure synchronous
 *     functions below so they can be unit-tested without a Worker runtime.
 *     The fetch() handler is thin glue over them.
 *   - The client never tells us depth: depth = pts * 10, always re-derived.
 *   - One entry per name per day, first come first served: the first dig to
 *     claim a name owns that slot until UTC midnight, and any later dig under
 *     the same name is rejected with 409. There is no sign-in, so the Worker
 *     cannot tell the original "Bob" from an imposter "Bob" - strict denial is
 *     the only rule that actually prevents a name being overwritten.
 *   - Entries are sorted deepest first, ties going to whoever got there first.
 *   - This is a friends leaderboard, not a tournament: the answer pack ships
 *     to the browser, so a determined cheater with devtools can post anything.
 *     The rate limit and date checks stop accidents and casual spam, not
 *     someone who really wants to fake a 7000 m dig.
 *
 * SHARED KEY (optional, see env.SHARED_KEY below):
 *   Set SHARED_KEY as a Worker secret and every POST /score must carry a
 *   matching X-Rat-Key header. IMPORTANT, read before relying on this:
 *   the game is a static site, so the key has to ship in config.js to the
 *   browser and is therefore readable by anyone via view-source. It filters
 *   drive-by scripts and stray bots; it is NOT authentication and must not be
 *   treated as a secret from a determined reader. Real protection would need
 *   Cloudflare Turnstile, where the client holds no secret at all.
 */

var DAY_MS = 86400000;
var MAX_ENTRIES = 300;            // entries kept per day
var BOARD_TOP = 50;               // rows returned by /board
var MAX_BODY = 4096;              // POST body cap, bytes
var RATE_PER_IP_DAY = 12;         // best-effort spam brake (KV, per UTC day)
var KEY_HEADER = 'x-rat-key';
var DAY_TTL = 60 * 60 * 24 * 400; // keep ~13 months of history, then KV evicts
var RL_TTL = 60 * 60 * 48;
var INDEX_KEY = 'days:index';      // small winners-only rollup, one KV key
var INDEX_DAYS = 60;               // matches the /days cap
var MAX_PTS = 700;                // 7 prompts x 100 (The Giant Rat)

// ---------------------------------------------------------- pure helpers

function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function isDayKey(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  var ms = Date.parse(s + 'T00:00:00Z');
  if (isNaN(ms)) return false;
  // round-trip: rejects rollover junk like 2026-13-40 that lenient
  // Date.parse implementations quietly accept
  return new Date(ms).toISOString().slice(0, 10) === s;
}

// Printable, single-spaced, max 18 code points, or null if there is nothing left.
function cleanName(s) {
  if (typeof s !== 'string') return null;
  var n = s.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (!n) return null;
  var chars = Array.from(n);
  if (chars.length > 18) n = chars.slice(0, 18).join('');
  return n;
}

// Two players with the same name are the same player, whatever the casing.
function nameKey(name) {
  return String(name).trim().toLowerCase();
}

/**
 * validateScore(body, nowMs) -> {ok:true, entry} | {ok:false, error}
 * The only door into the store. Everything the client claims is checked here;
 * depth is not even accepted - it is derived from pts on the way out.
 */
function validateScore(body, nowMs) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'expected a JSON object' };
  }
  var name = cleanName(body.name);
  if (!name) return { ok: false, error: 'name must be 1-18 characters' };
  if (!isDayKey(body.date)) return { ok: false, error: 'date must be YYYY-MM-DD' };
  var today = utcDay(nowMs), yesterday = utcDay(nowMs - DAY_MS);
  if (body.date !== today && body.date !== yesterday) {
    return { ok: false, error: 'date must be today or yesterday (UTC)' };
  }
  var pts = body.pts;
  if (typeof pts !== 'number' || !isFinite(pts) || Math.floor(pts) !== pts ||
      pts < 0 || pts > MAX_PTS) {
    return { ok: false, error: 'pts must be a whole number between 0 and ' + MAX_PTS };
  }
  var crowned = body.crowned === true;
  if (crowned && pts < 100) {
    return { ok: false, error: 'a crowned dig scores at least 100 pts' };
  }
  return {
    ok: true,
    entry: { key: nameKey(name), name: name, date: body.date, pts: pts,
             crowned: crowned, ts: nowMs }
  };
}

// Deepest first; ties go to whoever got there first. Never mutates the input.
function sortEntries(list) {
  return list.slice().sort(function (a, b) {
    return (b.pts - a.pts) || (a.ts - b.ts);
  });
}

/**
 * mergeEntry(dayObj, entry, nowMs) -> {day, rank, total, updated}
 * Appends the entry, sorts, caps the list. The upsert branch (same key already
 * present -> keep the better of the two) is kept as a safety net for boards
 * written before one-name-per-day existed, but POST /score refuses a claimed
 * name before it ever gets here, so a fresh day always takes the append path.
 */
function mergeEntry(dayObj, entry, nowMs) {
  var list = (dayObj && dayObj.entries) || [];
  var idx = -1;
  for (var i = 0; i < list.length; i++) if (list[i].key === entry.key) { idx = i; break; }
  var updated = false;
  if (idx === -1) { list.push(entry); updated = true; }
  else if (entry.pts > list[idx].pts) { list[idx] = entry; updated = true; }
  var sorted = sortEntries(list);
  var total = sorted.length;
  var rank = 0;
  for (var j = 0; j < total; j++) if (sorted[j].key === entry.key) { rank = j + 1; break; }
  // rank is computed on the full list; only what we store is capped
  if (total > MAX_ENTRIES) sorted = sorted.slice(0, MAX_ENTRIES);
  return { day: { date: entry.date, entries: sorted, updated: nowMs },
           rank: rank, total: total, updated: updated };
}

/**
 * claimOf(dayObj, key) -> existing entry | null
 *
 * The whole of the one-name-per-day rule. There is no authentication, so a
 * name cannot be proven to belong to whoever typed it; the only coherent
 * policy is that the first claim owns the slot and every later claim is
 * refused. Returns the stored entry when the name is taken, null when free.
 */
function claimOf(dayObj, key) {
  var list = (dayObj && dayObj.entries) || [];
  for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i];
  return null;
}

// One day's summary for the archive page: how many digs, and who won.
function daySummary(dayObj) {
  var entries = (dayObj && Array.isArray(dayObj.entries)) ? dayObj.entries : [];
  var sorted = sortEntries(entries);
  var w = sorted[0] || null;
  return {
    date: (dayObj && dayObj.date) || null,
    digs: entries.length,
    winner: w ? { name: w.name, depth: w.pts * 10, crowned: !!w.crowned } : null
  };
}

// What clients are allowed to see. ts stays so tie-breaks are explicable.
function publicEntry(e) {
  return { name: e.name, depth: e.pts * 10, crowned: !!e.crowned, ts: e.ts };
}

/**
 * keyOk(given, expected) -> bool
 * Length-independent XOR accumulate so a wrong key does not bail out early on
 * the first differing byte. Not a real constant-time guarantee in JS (the
 * language has no way to promise it), but it removes the cheap timing oracle.
 */
function keyOk(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string') return false;
  if (!expected) return true;                  // no key configured: open door
  if (given.length !== expected.length) return false;
  var diff = 0;
  for (var i = 0; i < expected.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

// ------------------------------------------------------------- HTTP glue

function corsHeaders(extra) {
  var h = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    // X-Rat-Key must be listed here: it is not a CORS-safelisted header, so a
    // request carrying it triggers an OPTIONS preflight that this Worker has to
    // approve, or the browser drops the POST before it is ever sent.
    'Access-Control-Allow-Headers': 'Content-Type, X-Rat-Key',
    'Access-Control-Max-Age': '86400'
  };
  if (extra) for (var k in extra) h[k] = extra[k];
  return h;
}

function json(body, status, cache) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: corsHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache || 'no-store'
    })
  });
}

/**
 * bumpIndex(indexObj, dayObj) -> {index, changed}
 *
 * Maintains a small winners-only rollup in ONE KV key so GET /days costs a
 * single read instead of 1 list + 60 reads of full day objects. This is the
 * difference between fitting the Workers free tier and not: a full day object
 * is ~28 KB once it fills up, so reading 60 of them parses ~1.7 MB of JSON and
 * blows the free tier's 10 ms CPU budget long before the 100,000 reads/day
 * budget is anywhere near exhausted.
 *
 * Newest day first. Only returns changed:true when the rollup would actually
 * differ, because KV writes are the scarcest free-tier resource (1,000/day)
 * and most digs do not displace the day's leader.
 */
function bumpIndex(indexObj, dayObj) {
  var sum = daySummary(dayObj);
  var list = (indexObj && Array.isArray(indexObj.days)) ? indexObj.days : [];
  var out = [];
  var found = false;
  for (var i = 0; i < list.length; i++) {
    var e = list[i];
    if (!e || !e.date) continue;
    if (e.date === sum.date) {
      if (found) continue;   // drop duplicates left by a half-written index
      out.push(sum);
      found = true;
    } else {
      out.push(e);
    }
  }
  if (!found) out.push(sum);
  out.sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0); });
  if (out.length > INDEX_DAYS) out = out.slice(0, INDEX_DAYS);
  return { index: { days: out }, changed: JSON.stringify(out) !== JSON.stringify(list) };
}

async function handleDays(env, limit) {
  var idx = await env.BOARD.get(INDEX_KEY, 'json');
  if (idx && Array.isArray(idx.days) && idx.days.length) {
    return idx.days.slice(0, limit);
  }
  // Cold start: no index yet (fresh deploy, or it aged out). Rebuild it the
  // slow way this once - expensive, but it only happens when the rollup is
  // missing, and the next successful POST writes it back.
  var listed = await env.BOARD.list({ prefix: 'day:' });
  var dates = [];
  for (var i = 0; i < listed.keys.length; i++) {
    dates.push(listed.keys[i].name.slice(4)); // strip 'day:'
  }
  dates.sort().reverse();
  dates = dates.slice(0, Math.min(limit, INDEX_DAYS));
  var days = [];
  for (var j = 0; j < dates.length; j++) {
    var day = await env.BOARD.get('day:' + dates[j], 'json');
    days.push(daySummary(day));
  }
  return days;
}

export default {
  async fetch(request, env) {
    var url = new URL(request.url);
    var path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    if (request.method === 'GET' && (path === '/' || path === '')) {
      return json({ ok: true, game: 'rattle', api: 'v1' });
    }

    if (request.method === 'GET' && path === '/board') {
      var date = url.searchParams.get('date') || utcDay(Date.now());
      if (!isDayKey(date)) return json({ ok: false, error: 'date must be YYYY-MM-DD' }, 400);
      var day = await env.BOARD.get('day:' + date, 'json');
      var entries = (day && Array.isArray(day.entries)) ? day.entries : [];
      var top = sortEntries(entries).slice(0, BOARD_TOP).map(publicEntry);
      return json({ ok: true, date: date, total: entries.length, board: top },
                  200, 'public, max-age=20');
    }

    // Cheap "is this name free today?" probe used by the client to warn a
    // player before they finish a dig. Advisory only - the authoritative
    // check happens again inside POST /score, because the board can change
    // between this call and the upload.
    if (request.method === 'GET' && path === '/name') {
      var nd = url.searchParams.get('date') || utcDay(Date.now());
      if (!isDayKey(nd)) return json({ ok: false, error: 'date must be YYYY-MM-DD' }, 400);
      var q = cleanName(url.searchParams.get('name') || '');
      if (!q) return json({ ok: false, error: 'name is required' }, 400);
      var dn = await env.BOARD.get('day:' + nd, 'json');
      var heldN = claimOf(dn, nameKey(q));
      return json({ ok: true, taken: !!heldN, depth: heldN ? heldN.pts * 10 : null },
                  200, 'public, max-age=5');
    }

    if (request.method === 'GET' && path === '/days') {
      var limit = parseInt(url.searchParams.get('limit') || '30', 10);
      if (!isFinite(limit) || limit < 1) limit = 30;
      limit = Math.min(60, limit);
      var days = await handleDays(env, limit);
      return json({ ok: true, days: days }, 200, 'public, max-age=60');
    }

    if (request.method === 'POST' && path === '/score') {
      var cl = parseInt(request.headers.get('content-length') || '0', 10);
      if (cl > MAX_BODY) return json({ ok: false, error: 'body too large' }, 413);

      // Shared key, checked BEFORE the rate-limit counter is touched so that
      // requests rejected for a bad key cost no KV writes. With no SHARED_KEY
      // set in the Worker env this is a no-op and the endpoint stays open.
      if (!keyOk(request.headers.get(KEY_HEADER) || '', env.SHARED_KEY || '')) {
        return json({ ok: false, error: 'missing or bad ' + KEY_HEADER + ' header' }, 403);
      }

      // Best-effort spam brake. KV is eventually consistent, so this stops
      // casual abuse; it is not a security boundary.
      var perDay = parseInt(env.RATE_LIMIT, 10) || RATE_PER_IP_DAY;
      var ip = request.headers.get('cf-connecting-ip') || 'anon';
      var rlKey = 'rl:' + ip + ':' + utcDay(Date.now());
      var hits = parseInt(await env.BOARD.get(rlKey) || '0', 10) || 0;
      if (hits >= perDay) {
        return json({ ok: false, error: 'too many digs from here today - try again tomorrow' }, 429);
      }
      await env.BOARD.put(rlKey, String(hits + 1), { expirationTtl: RL_TTL });

      var body;
      try {
        body = await request.json();
      } catch (e) {
        return json({ ok: false, error: 'body must be JSON' }, 400);
      }
      var v = validateScore(body, Date.now());
      if (!v.ok) return json({ ok: false, error: v.error }, 400);

      var existing = await env.BOARD.get('day:' + v.entry.date, 'json');

      // One name per day: refuse anything that would overwrite a claim.
      // This runs AFTER the rate-limit write so that hammering an existing
      // name still burns the caller's quota rather than being free.
      var held = claimOf(existing, v.entry.key);
      if (held) {
        return json({
          ok: false, taken: true,
          error: 'that name is already on today\u2019s board (' +
                 (held.pts * 10) + ' m) - pick a different one'
        }, 409);
      }

      var m = mergeEntry(existing, v.entry, Date.now());
      await env.BOARD.put('day:' + v.entry.date, JSON.stringify(m.day),
                          { expirationTtl: DAY_TTL });

      // Keep the cheap /days rollup in step, but only pay the write when the
      // day's leader actually moved. A failure here must never lose a player's
      // dig: the board object above is already committed, and /days falls
      // back to rebuilding from it until the next winner lands.
      try {
        var curIdx = await env.BOARD.get(INDEX_KEY, 'json');
        var bumped = bumpIndex(curIdx, m.day);
        if (bumped.changed) {
          await env.BOARD.put(INDEX_KEY, JSON.stringify(bumped.index));
        }
      } catch (e) {
        // deliberately swallowed - see above
      }

      return json({
        ok: true,
        updated: m.updated,
        rank: m.rank,
        total: m.total,
        leader: m.day.entries.length ? publicEntry(m.day.entries[0]) : null
      });
    }

    return json({ ok: false, error: 'not found' }, 404);
  }
};
