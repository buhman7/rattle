/* Rattle configuration.
 *
 * SHARED LEADERBOARD (optional).
 * Leave RATTLE_API empty and the game is 100% local - nothing is uploaded
 * anywhere, exactly as before. Paste your Cloudflare Worker URL below to turn
 * on the shared board ("Today, everywhere" + previous-day winners in the hall,
 * and a rank line on the results screen). Note this is a SECOND deployment -
 * GitHub Pages serves the game, Cloudflare Workers run the board, and Pages
 * cannot host the board itself. See README.md -> "Scores & shared leaderboard":
 *
 *     window.RATTLE_API = 'https://rattle-api.YOUR-SUBDOMAIN.workers.dev';
 *
 * Full setup: README.md -> "Scores & the shared leaderboard". The Worker code
 * lives in server/ and runs on Cloudflare's free tier.
 */
window.RATTLE_API = 'https://rattle-api.buhmoment.workers.dev';

/* SHARED KEY (optional, only if you set SHARED_KEY on the Worker).
 *
 *   npx wrangler secret put SHARED_KEY      # in server/
 *   window.RATTLE_KEY = 'the-value-you-typed';
 *
 * LEAVE THIS EMPTY unless the Worker has a SHARED_KEY secret, and leave the
 * Worker secret unset unless you set it here too - the two must match or every
 * upload is rejected with a 403.
 *
 * ONE NAME PER DAY: with the board on, the first dig to claim a name owns it
 * until UTC midnight and any later dig under the same name is refused (409),
 * however deep. There is no sign-in, so the Worker cannot tell the original
 * "Bob" from an imposter - strict denial is the only rule that stops a name
 * being overwritten. Play again tomorrow to use your own name.
 *
 * The Worker also exposes GET /name?date=YYYY-MM-DD&name=the+name so the game
 * can warn you about a clash while you are still typing. That probe is
 * advisory: if it cannot reach the server the answer is "unknown", never
 * "free", and the Worker checks again on every upload.
 *
 * BE HONEST WITH YOURSELF ABOUT WHAT THIS BUYS: this file is served to the
 * browser, so view-source reveals the key to anyone who looks. It stops drive-by
 * scripts and stray bots, not a person. It is a gate on the road, not a lock on
 * the door. The server still re-derives depth from points and rejects
 * out-of-range or impossible dates, so scores cannot be inflated - but a
 * determined reader can still post under any name.
 */
window.RATTLE_KEY = 'boid123';
