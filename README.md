# Rattle

**A rat-themed quiz game for the GitHub Pages.** Answer obscure prompts, and every
correct answer drops you further down. Start on the subway platform. Keep going.
Past the turnstiles, along the tracks, into the storm drain, down through the sewer,
and finally into **The Giant Rat** at 7000 m.

Depth is score. The deeper you get, the more points.

---

## Deploy (2 minutes, no build step)

There is no bundler, no npm, no transpiler. The game is plain HTML/CSS/JS.

1. Create a repo and push this folder to it.
2. **Settings -> Pages -> Source: Deploy from a branch**
3. Branch: `main`, folder: `/ (root)`. Save.
4. Your game is live at `https://<you>.github.io/<repo>/`.

That is the whole deployment. If you put the files in a subfolder instead of the
root, nothing breaks - relative paths are used everywhere.

### One thing Pages cannot guess: the share card

When someone pastes your link into a chat app it should show the rat, not a blank
rectangle. `og:image` and `og:url` have to be **absolute** URLs, and crawlers do not
run JavaScript, so they ship as placeholders. Fill them in once, after you push:

```
python3 tools/set_og_url.py
```

It reads `git remote get-url origin` and rewrites the three tags in `index.html`.
Commit that. `og.png` (1200x630) is already in the repo, so the card works the
moment the URLs are right.

Check it at <https://www.opengraph.xyz/> or just paste the link into a chat app.
Until you do, the link still works - it just has no picture.

### Testing it locally

Because there is no server, you can just open the file:

```
open index.html          # macOS
xdg-open index.html      # Linux
start index.html         # Windows
```

If your browser blocks something over `file://`, use any static server instead:

```
python3 -m http.server 8000
```

---

## How scoring works

Every answer you type is matched against that prompt's answer list and drops into
a tier. The tier sets your points, and points are metres down.

| Tier | Name | Points | Metres | Meaning |
|---|---|---|---|---|
| 1 | Street Rat | 10 | 100 | The answer everyone blurts out |
| 2 | House Mouse | 15 | 150 | Sounds obscure. Everyone reached for it |
| 3 | Jerry | 30 | 300 | A solid, well known answer |
| 4 | Fat Rat | 60 | 600 | Genuinely uncommon |
| 5 | Pizza Rat | 85 | 850 | True obscurity |
| 6 | **The Giant Rat** | **100** | **1000** | **One answer per prompt** |

The **The Giant Rat** tier holds exactly one answer per prompt, enforced by the
pack generator so it cannot silently regress. Find it and you are crowned. There
is nothing below it to fall back on. Rarity headings in a sheet are matched
case-insensitively, so `pizza rat`, `Pizza Rat` and `PIZZA RAT` all land on the
same tier; the canonical spelling is what the game shows the player.

A perfect run is 7 prompts x 100 = **700 points = 7000 m**.

### Matching

Answers are matched case-insensitively, punctuation-insensitively, and articles
are ignored (`the cheddar` == `cheddar`). Aliases are supported per answer -
`doc martens`, `dr martens` and `dr. martens` all resolve to the same answer.
Near-misses are caught: type `alletway` and it offers *did you mean alleyway?*
- press Enter and that becomes your answer.

---

## The answers live in files, not in the code

Every day's answers are one plain-text sheet: `answers/<YYYY-MM-DD>.txt`. The
game fetches the sheet for the day it is being played, so **you can write the
answers without touching JavaScript, rebuilding, or redeploying code** - drop
in a file and the next dig picks it up.

The shipped files are empty templates. They hold the full format and the
comment header, but no answers yet.

Each sheet is seven questions. Under every question the six rarity tiers are
listed in order, cheapest to dearest, with the **rarest slot last and exactly
one answer in it**:

```
Q| Name a type of cheese
H| Starts with c

CRUMB
  cheddar
  brie
TOO CHEESY
  mozzarella
MISCHIEF
  raclette
BURROWER
  gruyere
SEWER RAT
  tile cheese
RAT KING
  casu marzu=casu marzu,su casu
```

There is no cap on how many answers a tier may hold. Aliases are written after
the canonical answer, separated by `,` or `=` - both parsers treat them the
same way, and `tools/sheet.py` and the browser agree on the result.

A tier with no answers under it is fine; a question with no answers anywhere is
skipped, so a half-filled sheet still plays. Check your work:

```
python3 tools/sheet.py validate      # every sheet in answers/
```

The game day is **UTC, never local time**: the shaft resets at 00:00 UTC, so a
dig played in Tokyo and one played in London are the same seven prompts.

### Queuing sheets up in advance

You can write any day's sheet whenever you like - long before that day arrives.
The game fetches `answers/<today>.txt` at the moment the dig starts, so there is
no window and no rotation to keep in step with. A sheet filed for 2041 is played
on 2041-06-01 exactly like one filed for today.

Write specific days:

```
python3 tools/sheet.py --new 2027-06-01 2027-06-02
```

Or a whole stretch at once:

```
python3 tools/sheet.py --new-range 2027-06-01 2027-06-30
```

`--new` with no arguments fills the default 30-day window (2026-12-10 through
2027-01-08) with only the days that are missing. It never overwrites a sheet
that already exists, so re-running it after you have written answers is safe -
it will tell you what it left alone. A range is capped at 400 days so a mistyped
year cannot write a thousand files at you.

`validate` reports sheets outside the default window as *queued*, not as broken,
because they are not broken.

### When you run out of sheets

Nothing breaks. If `answers/2027-01-09.txt` is missing or empty the game does
not start a dig and says so plainly - *"no answers on this sheet yet"* - rather
than serving seven blanks. Write the file and it plays.

Copy any existing template forward:

```
cp answers/2026-12-10.txt answers/2027-01-09.txt
```

---

## Scores & the shared leaderboard

Scores are stored in `localStorage` on the device (`rattle.v1`). The Hall of
Fame shows every logged dig per day, deepest first, plus who found the Rat
King. By default **nothing is uploaded anywhere** - the game is fully local and
works on `file://`.

### Read this first: the board is a *second* deployment

GitHub Pages serves **static files only** - it cannot run the leaderboard, so
the two live in different places and you set them up separately:

| | Where it runs | What it does |
|---|---|---|
| **The game** | GitHub Pages | everything: art, sound, prompts, local scores |
| **The board** | Cloudflare Workers | stores and ranks scores from every player |

Pages alone gives you a complete game with local scores. The shared board is an
add-on you switch on afterwards. It is *not* optional glue you can forget about:
if you never deploy the Worker, leave `config.js` empty and the game never makes
a network call at all.

To switch on the shared board you deploy one small Cloudflare Worker (free tier
is plenty), which takes about five minutes:

```
npm install -g wrangler
wrangler login                    # free Cloudflare account
cd server
wrangler kv namespace create BOARD    # prints an id - paste it into wrangler.toml
wrangler deploy                   # prints your https://....workers.dev URL
```

Then paste that URL into `config.js` at the repo root and commit. That is the
whole integration - `config.js` is the only file that changes, and leaving it
empty restores the fully-local game.

#### What "free tier" actually means here

Yes, Workers and KV are both free at this scale, but the ceilings are low
enough that they are worth knowing about:

| Free tier | Limit | Rattle's use |
|---|---|---|
| Worker requests | 100,000/day | never close |
| Worker CPU | **10 ms per request** | the one that mattered - see below |
| KV reads | 100,000/day | fine |
| KV writes | **1,000/day** | ~500 digs/day, see below |
| KV same-key writes | **1 per second** | a real throttle, see below |

Three honest consequences:

- **The archive is served from a rollup, not from the day objects.** `/days`
  used to read 60 full day objects (~1.7 MB of JSON) to print 60 one-line
  winners, which blows the 10 ms CPU cap as history fills up. It now reads a
  single small winners-only key that `POST /score` rewrites *only* when the day's
  leader actually moves. 61 KV operations became 1.
- **Writes, not reads, are your ceiling.** Each dig writes two keys, so the
  free tier holds roughly **500 digs a day**. Plenty for a friends board; if
  you ever outgrow it the paid tier is $5/month.
- **KV allows one write per second to the same key**, and the day object is
  shared by everyone. Two players posting in the same second can collide and
  one dig is lost. This is inherent to storing a day as one object; it is
  unlikely among friends, and the alternative (a key per player) burns the
  1,000-write budget far faster.

With the board on you get:

- a **Today, everywhere** top-10 in the Hall of Fame, refreshed when you open it;
- a **Previous days** list - who won each day and how deep they went;
- a rank line on the results screen after every scored dig.

The Worker (`server/src/worker.js`) validates everything server-side: names are
trimmed and capped, the date must be today or yesterday in UTC, points must be
whole numbers 0-700, a crown requires a real Rat King (>=100 pts), depth is
recomputed from points and never trusted from the client, and each IP is limited
to 12 digs a day. History is kept ~13 months in KV and then ages out on its own.

### One name per day

The first dig to use a name owns that slot until UTC midnight. Any later dig
under the same name - however deep - is **refused with HTTP 409**, so nobody can
overwrite somebody else's place on the board. Casing and padding do not help
(`Remy`, `remy` and ` Remy ` are the same player).

This is deliberately strict, and the strictness is forced by there being no
sign-in: the Worker has no way to prove that the second "Bob" is not the first
Bob, so it cannot let either of them through. Two consequences worth knowing:

- **Play again tomorrow** under the same name. Boards are stored per UTC day, so
  a daily player is never locked out by their own previous dig.
- **A typo costs you the day.** If you claim a name you meant to type differently,
  you cannot re-post under it. The client now checks as you type and warns before
  you dig, which is the mitigation - but it is advisory.

The client also probes `GET /name?date=…&name=…` while you type, so a clash is
usually spotted before the dig rather than after. That probe is a courtesy:
if it cannot reach the server it returns *unknown*, never *free*, and the Worker
re-checks on upload regardless.

**Honesty note:** the answer pack ships to the browser (it has to - the game is
client-side), so the board is best-effort, not tournament-grade. A determined
cheater with devtools can post anything. For a friend group that is fine; the
validation above exists to keep typos, scripts and old dates off the board, not
to stop a targeted attack.

Without `config.js` set, the shared-board elements quietly hide themselves and
everything else behaves exactly as before.

---

## Files

```
index.html          the whole app + share-card tags
style.css           styling
config.js           shared-board URL - empty by default (fully local)
js/game.js          state machine, scoring, dig logic
js/net.js           shared-board transport - no-ops when config.js is empty
js/render.js        canvas renderer - subway -> sewer -> deep
js/audio.js         WebAudio, no audio files
assets/pack.js      zone list + scoring constants
assets/sprites.js   generated pixel art
og.png              generated share card, 1200x630
answers/            one text file per day - the answer sheets
server/wrangler.toml  shared-board Worker config (paste your KV id here)
server/src/worker.js  shared-board API - validate, merge, rank, rate-limit
tools/sheet.py      answer-sheet validator (tools/sheet.py validate)
tools/gen_sprites.py  pixel art generator
tools/gen_og.py     share card generator
tools/set_og_url.py fills in the absolute share URLs from your git remote
.nojekyll           turns Jekyll off - see below
.gitignore          keeps _dev/, __pycache__ and wrangler leftovers out
_dev/               test harness - gitignored, never deployed
```

### Regenerating assets

```
python3 tools/gen_sprites.py    # writes assets/sprites.js
python3 tools/gen_og.py         # writes og.png from the real sprites
```

All three are safe to re-run and produce identical output for identical input.
`gen_og.py` needs Pillow (`pip install pillow`) and reads the palette straight out
of `assets/sprites.js`, so it never drifts from the in-game art.

### A note on Jekyll

Pages runs Jekyll by default. It is harmless here - nothing in the shipped files
contains `{{` or `{%`, and no file has front matter, so Jekyll just copies them -
but `.nojekyll` is committed anyway so the build can never surprise you.

### Tests

Everything runs under QuickJS against a DOM stub - no browser needed:

```
python3 _dev/test.py          # game logic: answer round-trips, digs, scoring, hall
python3 _dev/test_utc.py      # same answers for everyone: UTC days, JS == Python picks
python3 _dev/test_net.py      # shared-board client: request shapes, the off switch
python3 _dev/test_worker.py   # shared-board server: validation, merge, rank, cap
```

`_dev/` is already in `.gitignore`, so it never reaches Pages.

---

## Changing the shared board

The client never decides ranks - the Worker does. `js/net.js` is a thin
transport (four functions, all no-ops when `config.js` is empty), and every
rule that matters lives in `server/src/worker.js` as pure functions
(`validateScore`, `mergeEntry`, `daySummary`), which is why `_dev/test_worker.py`
can exercise them without a server. To run the board against a local dev
server: `cd server && wrangler dev`, then point `config.js` at the local URL.

The storage layer on the client is still one pair of functions
(`loadState` / `saveState` in `js/game.js`), so the local hall and the shared
board stay independent - breaking one never breaks the other.
