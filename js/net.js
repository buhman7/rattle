/* Rattle - shared board transport.
 *
 * Thin, defensive wrapper around the optional Cloudflare Worker backend.
 * Rules:
 *   - With no API configured (or no fetch, e.g. very old browsers) every call
 *     resolves to null and NO network request is made. The game is identical
 *     to the fully-local version, including on file://.
 *   - Nothing here ever throws or hangs the UI: every call settles within
 *     TIMEOUT ms with either data or null.
 *   - The server re-derives depth from pts and validates the date itself;
 *     whatever we send is a suggestion, not an order.
 *   - If config.js sets window.RATTLE_KEY it is sent as an X-Rat-Key header
 *     on the upload. It is public by nature (this is a static site), so it is a
 *     spam filter, not authentication.
 */
(function () {
  'use strict';

  var API = String(window.RATTLE_API || '').replace(/\/+$/, '');
  var KEY = String(window.RATTLE_KEY || '');
  var TIMEOUT = 6000;

  function enabled() {
    return !!API && typeof fetch === 'function';
  }

  // Normalised score payload - mirrors the server's validateScore().
  // The 18-character cap counts CODE POINTS, exactly like cleanName() in
  // server/src/worker.js. A plain .slice(0, 18) counts UTF-16 units instead,
  // which would saw an emoji name in half and post a lone surrogate.
  function payload(name, date, pts, crowned) {
    var n = String(name == null ? '' : name)
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    var chars = Array.from(n);
    if (chars.length > 18) n = chars.slice(0, 18).join('');
    return { name: n, date: date, pts: pts, crowned: !!crowned };
  }

  function race(p) {
    var t;
    var bail = new Promise(function (res) {
      t = setTimeout(function () { res(null); }, TIMEOUT);
    });
    return Promise.race([p, bail]).then(function (v) {
      clearTimeout(t);
      return v;
    });
  }

  function get(path) {
    if (!enabled()) return Promise.resolve(null);
    return race(fetch(API + path)
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; }));
  }

  /**
   * nameTaken(date, name) -> Promise<true|false|null>
   *
   * Asks the board whether this name already went down today, so a player can
   * be warned while still typing instead of finding out after a full dig.
   * null means "unknown" (no API, offline, timeout) and must never be read as
   * "free" - the Worker re-checks on POST /score and returns 409 regardless.
   */
  function nameTaken(date, name) {
    var n = payload(name, date, 0, false).name;
    if (!n) return Promise.resolve(null);
    return get('/name?date=' + encodeURIComponent(date) +
               '&name=' + encodeURIComponent(n))
      .then(function (r) {
        return (r && r.ok) ? !!r.taken : null;
      });
  }

  function postScore(entry) {
    if (!enabled()) return Promise.resolve(null);
    var body = payload(entry.name, entry.date, entry.pts, entry.crowned);
    var headers = { 'Content-Type': 'application/json' };
    if (KEY) headers['X-Rat-Key'] = KEY;
    return race(fetch(API + '/score', {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(body)
    })
      .then(function (r) { return r.json().catch(function () { return null; }); })
      .catch(function () { return null; }));
  }

  window.Net = {
    enabled: enabled,
    payload: payload,
    hasKey: function () { return !!KEY; },
    nameTaken: nameTaken,
    board: function (date) { return get('/board?date=' + encodeURIComponent(date)); },
    days: function () { return get('/days?limit=30'); },
    postScore: postScore
  };
})();
