/**
 * RATTLE - the static world.
 *
 * ZONES ONLY. Every answer lives in answers/<date>.txt and is fetched at
 * runtime by js/sheets.js; every point value lives in js/sheets.js (RARITY).
 * There is deliberately no prompt list and no answer list in this file - the
 * last time both lived here, editing one answer meant editing a 23 KB blob and
 * redeploying the whole game.
 *
 * A zone is a horizontal band of the shaft. depth is in metres, and points
 * convert to metres at Sheets.POINTS_TO_METRES, so zone depths and answer
 * points have to stay consistent with each other: a perfect run is
 * 7 x 100 points = 7000 m, which must land inside the last zone.
 *
 * The how-to screen walks this array to draw the depth ruler, so reordering
 * or editing depths changes what players are told the shaft looks like.
 *
 * Zones are named after PLACES and never after a rarity. Zone 7 used to be
 * "The Giant Rat", which is also the rarest tier, so "you reached The Giant
 * Rat" and "The Giant Rat is worth 100 points" were the same sentence
 * meaning two different things. These names are mirrored in ZONES in
 * tools/sheet.py, and _dev/test_sheet.py fails if they ever collide again.
 */
const PACK = {
  "version": 2,
  "zones": [
    {
      "id": 0,
      "name": "The Concourse",
      "depth": 0,
      "flavour": "Daylight, tiles, a busking saxophone."
    },
    {
      "id": 1,
      "name": "The Turnstiles",
      "depth": 300,
      "flavour": "Tap, tap, tap. The hum of the vents."
    },
    {
      "id": 2,
      "name": "The Third Rail",
      "depth": 900,
      "flavour": "Live rail. Wind from a passing train."
    },
    {
      "id": 3,
      "name": "The Storm Drain",
      "depth": 2000,
      "flavour": "Water moving somewhere you cannot see."
    },
    {
      "id": 4,
      "name": "The Brick Vault",
      "depth": 4000,
      "flavour": "Brick arches, fatbergs, the smell."
    },
    {
      "id": 5,
      "name": "The Black Water",
      "depth": 6000,
      "flavour": "Nothing has seen daylight in a century."
    },
    {
      "id": 6,
      "name": "The Nest",
      "depth": 7000,
      "flavour": "Two eyes the size of dinner plates."
    }
  ]
};
