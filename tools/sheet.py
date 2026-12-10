#!/usr/bin/env python3
"""RATTLE answer sheets - generate, parse and validate answers/*.txt

WHY THIS IS A SEPARATE FOLDER
    The answers used to be baked into assets/pack.js, which meant editing an
    answer meant editing a 23 KB minified-ish blob and redeploying. Now each
    day is one plain text file in answers/ and the browser fetches the one it
    needs. Static files, so GitHub Pages still needs no server.

A SHEET IS TWO SECTIONS
    SECTION 1  the seven questions, one per Qn| line, numbered 1 to 7.
    SECTION 2  the answers: six rarity headings per question, answers
               indented underneath.

    They are separate on purpose. Drafting the questions is a different job
    from answering them, and interleaving the two meant editing a question
    could silently orphan the answers under it.

FILE FORMAT
    Comment    a line whose first non-space character is #
    Question   Q1| the prompt the player sees       (exactly 7, numbered)
    Rarity     Street Rat | House Mouse | Jerry | Fat Rat |
               Pizza Rat | The Giant Rat
               on its own line. A trailing | is optional decoration.
    Answer     an INDENTED line under a rarity. Anything not indented and not
               a directive or rarity heading is an error, with a line number.

    The first rarity in the ladder (Street Rat) opens each answer block, so
    blocks pair with questions by order: block 1 is Q1, block 7 is Q7. The
    template always prints all six headings, and the validator fails loudly
    if the block count ever stops matching the question count.

NO ALIASES, NO HINTS - BOTH REMOVED ON PURPOSE
    There used to be an `answer=alias1,alias2` form and an `H|` hint line.
    Both are gone and both now raise an error rather than being ignored:

      - Hints made a question easier for no extra points, which is the one
        thing this game must not do.
      - Aliases duplicated what the matcher in js/match.js already does. It
        uses Damerau-Levenshtein (so a transposition costs one edit, not two)
        against a length-scaled budget: under 5 characters is exact-only,
        5-8 takes 1 edit, 9-12 takes 2, 13+ takes 3. Verified: "alletway"
        finds "alleyway", "racklette" finds "raclette", and "mart1n" finds
        "martin" - the last by edit distance, not by any digit folding.
        An author-maintained spelling list is a second, weaker copy of that,
        and the two drifting apart is exactly the bug worth preventing.

    Write each answer the way a correct player would type it. Nothing else.

UNCAPPED
    Every rarity takes as many answers as you like. The only enforced rule is
    that The Giant Rat holds exactly one. A sheet with no answers is a valid
    "not filled in yet" state, not an error, so a fresh template is playable
    the moment the questions are in.

USAGE
    python3 tools/sheet.py            validate every sheet, print a summary
    python3 tools/sheet.py --new      create any missing date files
    python3 tools/sheet.py --strict   treat an unfilled sheet as an error
"""
import os
import re
import sys
import datetime as dt

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
ANSWERS = os.path.join(ROOT, 'answers')
BASE_DATE = dt.date(2026, 12, 10)
QUESTIONS_PER_SHEET = 7
DAYS = 1

# The rarity ladder. Points live here and nowhere else; the game reads them
# from the sheet header it generated, so a re-tune is one edit.
RARITY = [
    ('Street Rat',  10,  'the answer everyone blurts out'),
    ('House Mouse', 15,  "sounds obscure, is everyone's 2nd thought"),
    ('Jerry',       30,  'solid, well known'),
    ('Fat Rat',     60,  'genuinely uncommon'),
    ('Pizza Rat',   85,  'true obscurity'),
    ('The Giant Rat', 100, 'EXACTLY ONE - the rarest you can name'),
]
GIANT_RAT = RARITY[-1][0]
BY_NAME = {n: (p, d) for n, p, d in RARITY}

ZONE_DEPTH = [0, 300, 900, 2000, 4000, 6000, 7000]
# Headings are matched case-insensitively, so a sheet may say "street rat",
# "STREET RAT" or "Street Rat" - all resolve to the canonical spelling above.
CANON = {n.upper(): n for n, _, _ in RARITY}

# The seven depth zones, top of the shaft to the bottom, one per question.
# Printed into the template so the author can pace difficulty; must stay in
# step with PACK.zones in assets/pack.js, which is what the game reads.
#
# These are named after PLACES, never creatures or ranks, and that is
# deliberate. "The Giant Rat" used to be both zone 7 and the top rarity, so
# the results screen could say "you reached The Giant Rat" and "THE GIANT
# RAT" in the same breath while they meant different things.
# _dev/test_sheet.py and _dev/test_parity.py both assert the two lists stay
# disjoint, so that cannot quietly come back.
ZONES = [
    'The Concourse',   # 0 m
    'The Turnstiles',  # 300 m
    'The Third Rail',  # 900 m
    'The Storm Drain', # 2000 m
    'The Brick Vault', # 4000 m
    'The Black Water', # 6000 m
    'The Nest',        # 7000 m - the bottom
]


def dates():
    """The default window the 30 shipped templates cover.

    This is only the default for --new. The game itself has no window at all:
    it fetches answers/<today>.txt, so any date you write a file for gets
    played on that day, however far out.
    """
    return [BASE_DATE + dt.timedelta(days=i) for i in range(DAYS)]


def parse_range(args):
    """--new-range 2027-06-01 2027-06-30 -> the days in between, inclusive.

    Capped so a typo like 2099-01-01 cannot write a thousand files at you.
    """
    if '--new-range' not in args:
        return None
    i = args.index('--new-range')
    got = [a for a in args[i + 1:i + 3] if re.fullmatch(r'\d{4}-\d{2}-\d{2}', a)]
    if len(got) != 2:
        sys.exit('--new-range needs two dates: --new-range START END')
    a, b = (dt.date.fromisoformat(x) for x in got)
    if b < a:
        a, b = b, a
    days = (b - a).days + 1
    if days > 400:
        sys.exit('--new-range %s spans %d days; cap is 400' % (a.isoformat(), days))
    return [a + dt.timedelta(days=i) for i in range(days)]


def norm(s):
    """Must stay in step with norm() in js/game.js - both sides of a match."""
    s = str(s).lower().replace('\u2019', '').replace("'", '')
    s = re.sub(r'[^a-z0-9 ]+', ' ', s)
    s = re.sub(r'\b(a|an|the|some|of)\b', ' ', s)
    return re.sub(r'\s+', ' ', s).strip()


BAR = '# ' + '-' * 66
EQ = '# ' + '=' * 66


def template(date_key):
    """One blank sheet: 7 numbered questions, then 7 blocks of rarities.

    Written to be handed to a language model and filled in. Everything a
    filler needs is stated once, in the order they will meet it, and every
    blank is on a line that is obviously blank.
    """
    L = [
        EQ,
        '#  RATTLE - DAILY ANSWER SHEET  %s' % date_key,
        EQ,
        '#',
        '#  Fill in the blank lines. Everything else is instructions: change',
        '#  nothing but the blanks, and leave every comment line alone.',
        '#',
        BAR,
        '#  THE RULES',
        BAR,
        '#  1. There are exactly %d questions. Write one in each Qn| line in' % QUESTIONS_PER_SHEET,
        '#     SECTION 1, numbered 1 to %d, in the order players meet them.' % QUESTIONS_PER_SHEET,
        '#  2. SECTION 2 holds the answers. Each question gets one block of',
        '#     six rarity headings, in the order printed.',
        '#  3. Put each answer on its own line, indented by 4 spaces, directly',
        '#     under the rarity it belongs to. The indentation is what marks',
        '#     an answer - an unindented line that is not a rarity is an error.',
        '#  4. Street Rat through Pizza Rat take as many answers as you like.',
        '#     Leave a rarity empty if you have nothing for it.',
        '#  5. The Giant Rat takes EXACTLY ONE answer. That is the only hard',
        '#     rule in the whole format.',
        '#  6. Answers must be unique within a question. The same answer under',
        '#     two rarities is an error, not a bonus.',
        '#  7. Write each answer the way a correct player would type it. Do',
        '#     not list alternative spellings: the game matches misspellings',
        '#     by itself, so "alley way" and "dr mrtns" already find theirs.',
        '#  8. Do not use "#" at the start of an answer - that makes it a',
        '#     comment and it vanishes.',
        '#',
        BAR,
        '#  THE LADDER  (easiest first)',
        BAR,
    ]
    for name, pts, blurb in RARITY:
        L.append('#    %-14s %3d   %s' % (name, pts, blurb))
    L += [
        '#',
        '#  Points convert to depth at 10 metres each, so a perfect run of',
        '#  %d x 100 lands at 7000 m - the very bottom of the shaft.' % QUESTIONS_PER_SHEET,
        '#',
        BAR,
        '#  SECTION 1 - THE SEVEN QUESTIONS',
        BAR,
        '#  Nothing but the seven questions goes here.',
        '#',
        '#  Aim for a spread. Q1 should be guessable by anyone who has been',
        '#  underground once. Q%d should have one right answer that almost' % QUESTIONS_PER_SHEET,
        '#  nobody names - it is worth 100 points and only one player a day',
        '#  is likely to find it.',
        '#',
        '#  The bracketed zone is where each question is played. Use it to',
        '#  set the difficulty; do not write the zone into the question.',
        '#',
        '#    Q1  %-16s %5d m   the top of the shaft' % (ZONES[0], 0),
    ]
    for i in range(1, QUESTIONS_PER_SHEET):
        note = 'the bottom - one true answer' if i == QUESTIONS_PER_SHEET - 1 else ''
        L.append(('#    Q%d  %-16s %5d m   %s'
                  % (i + 1, ZONES[i], ZONE_DEPTH[i], note)).rstrip())
    L += ['#']
    for q in range(1, QUESTIONS_PER_SHEET + 1):
        L.append('Q%d|' % q)
    L += [
        '',
        EQ,
        '#  SECTION 2 - THE ANSWERS',
        EQ,
        '#  One block per question, in the same order as SECTION 1. The',
        '#  "# --- Qn ---" lines are comments and are ignored; they are here',
        '#  so you always know which question you are answering.',
        '#',
        '#  Type an answer on its own line, indented by 4 spaces, under the',
        '#  rarity it belongs to. Leave a rarity blank if you have nothing.',
        '#',
        '#  Example - one block filled in. Note that House Mouse and Fat Rat',
        '#  are left empty, which is normal and fine:',
        '#',
        '#    Street Rat|',
        '#        subway',
        '#        train',
        '#        platform',
        '#    House Mouse|',
        '#    Jerry|',
        '#        commuter',
        '#        season ticket holder',
        '#    Fat Rat|',
        '#    Pizza Rat|',
        '#    The Giant Rat|',
        '#        the thing under the stairs at the end of the platform',
        EQ,
        '',
    ]
    for i in range(QUESTIONS_PER_SHEET):
        L.append('# --- Q%d of %d : %s ---'
                 % (i + 1, QUESTIONS_PER_SHEET, ZONES[i]))
        for name, _pts, _blurb in RARITY:
            L.append('%s|' % name)
        if i != QUESTIONS_PER_SHEET - 1:
            L.append('')
    return '\n'.join(L) + '\n'


def parse(path):
    """-> (questions, errors, warnings). Never raises on a bad sheet.

    Questions come from the Qn| lines. Answers are collected into blocks and
    zipped onto the questions by order afterwards, which is what lets the two
    sections live apart in the file.
    """
    errors, warnings = [], []
    qs = []            # SECTION 1: {'line', 'n', 'q', 'r': {rarity: [answers]}}
    blocks = []        # SECTION 2: {'r': {rarity: [answers]}}, in file order
    rar = None         # the answer list currently being filled

    with open(path, encoding='utf-8') as fh:
        raw = fh.read().splitlines()

    for i, line in enumerate(raw, 1):
        s = line.rstrip()
        if not s.strip() or s.lstrip().startswith('#'):
            continue
        indented = s[:1].isspace()
        t = s.strip()

        m = re.match(r'^Q(\d+)\s*\|\s*(.*)$', t)
        if m:
            n = int(m.group(1))
            if qs and n != qs[-1]['n'] + 1:
                errors.append(
                    'line %d: question numbered Q%d, expected Q%d - number '
                    'them 1 to %d in order' % (i, n, qs[-1]['n'] + 1,
                                               QUESTIONS_PER_SHEET))
            qs.append({'line': i, 'n': n, 'q': m.group(2).strip(),
                       'r': {nm: [] for nm, _p, _d in RARITY}})
            rar = None
            continue
        if re.match(r'^Q\s*\|', t):
            errors.append('line %d: "Q|" must be numbered - write Q1| ... Q%d|'
                          % (i, QUESTIONS_PER_SHEET))
            continue
        if re.match(r'^H\s*\|', t):
            errors.append('line %d: H| hints are not part of the format any '
                          'more - delete the line' % i)
            continue

        head = re.sub(r'\s*\|\s*$', '', t)
        if head.upper() in CANON:
            name = CANON[head.upper()]
            # The first rarity in the ladder opens a block, as does any rarity
            # that turns up with no block open - so a block that only fills in
            # Jerry still parses rather than being thrown away.
            if rar is None or name == RARITY[0][0]:
                blocks.append({'r': {nm: [] for nm, _p, _d in RARITY}})
                if name != RARITY[0][0]:
                    warnings.append('line %d: answer block starts with %s, '
                                    'not %s' % (i, name, RARITY[0][0]))
            rar = blocks[-1]['r'][name]
            continue

        # anything else is an answer
        if not blocks:
            errors.append('line %d: answer "%s" before any rarity heading' % (i, t))
            continue
        if rar is None:
            errors.append('line %d: answer "%s" with no rarity above it' % (i, t))
            continue
        if not indented:
            errors.append('line %d: answer "%s" is not indented - indent it '
                          'under its rarity' % (i, t))
            continue
        if '=' in t:
            errors.append('line %d: "%s" uses the old alias form. Aliases are '
                          'gone - the game autocorrects misspellings, so just '
                          'write the answer' % (i, t))
            continue
        rar.append(t)

    if blocks and len(blocks) != len(qs):
        errors.append('%d questions but %d answer blocks - every question needs '
                      'its own block of six rarity headings'
                      % (len(qs), len(blocks)))
    for q, b in zip(qs, blocks):
        q['r'] = b['r']
    return qs, errors, warnings


def validate(path, strict=False):
    qs, errors, warnings = parse(path)
    name = os.path.basename(path)

    if not qs:
        return [], ['%s: no questions' % name]
    if all(not q['q'] for q in qs):
        state = 'EMPTY'
    elif all(q['q'] for q in qs):
        state = 'READY'
    else:
        state = 'PARTIAL'

    # Seven is the contract with the title screen, the 25s timer and the depth
    # math (7 x 100 pts = 7000 m, exactly the bottom zone). A warning by default
    # so small test fixtures stay usable; --strict turns it into a failure.
    if len(qs) != QUESTIONS_PER_SHEET:
        msg = '%s: %d questions, expected %d' % (
            name, len(qs), QUESTIONS_PER_SHEET)
        (errors if strict else warnings).append(msg)

    if state == 'EMPTY':
        if strict:
            errors.append('%s: sheet has no questions (--strict)' % name)
        return errors, warnings + [name + ': empty placeholder']

    for n, q in enumerate(qs, 1):
        tag = '%s Q%d' % (name, n)
        if not q['q']:
            if state != 'PARTIAL':
                errors.append('%s: missing Q%d|' % (tag, n))
            continue
        flat, seen = [], {}
        for rname, _pts, _blurb in RARITY:
            for entry in q['r'][rname]:
                k = norm(entry)
                if not k:
                    errors.append('%s: empty answer near "%s"' % (tag, entry))
                    continue
                if k in seen:
                    errors.append('%s: duplicate "%s" (also in %s)'
                                  % (tag, entry, seen[k]))
                seen[k] = rname
                flat.append(k)
        king = q['r'][GIANT_RAT]
        if king and len(king) != 1:
            errors.append('%s: The Giant Rat holds exactly one answer, found %d'
                          % (tag, len(king)))
        if not any(q['r'].values()):
            warnings.append('%s: "%s" has no answers yet' % (tag, q['q'][:34]))
        elif len(flat) < 6:
            warnings.append('%s: only %d answers - probably too easy to miss'
                            % (tag, len(flat)))

    # The game plays questions in order and assigns a zone by position, so a
    # gap in the middle would hand every later question the wrong depth. Not
    # something to paper over: say so, and stop.
    if state == 'PARTIAL':
        for n, q in enumerate(qs, 1):
            if not q['q']:
                errors.append('%s: Q%d is blank but others are not - the game '
                              'maps questions to depth zones by position, so '
                              'fill them in order or not at all'
                              % (name, n))
    return errors, warnings


def main():
    args = sys.argv[1:]
    strict = '--strict' in args
    if '--new' in args or '--new-range' in args:
        want = [a for a in args if re.fullmatch(r'\d{4}-\d{2}-\d{2}', a)]
        target = (parse_range(args) or
                  [dt.date.fromisoformat(w) for w in want] or dates())
        force = '--force' in args
        made = kept = 0
        for d in target:
            p = os.path.join(ANSWERS, d.isoformat() + '.txt')
            if os.path.exists(p):
                # Never clobber a sheet that has answers in it - that is the one
                # piece of work --new cannot redo. --force is for the opposite
                # case: the format changed and the blank template on disk is now
                # stale, which is only safe to overwrite while it is still blank.
                if not force:
                    kept += 1
                    continue
                qs, _, _ = parse(p)
                if any(e for q in qs for v in q['r'].values() for e in v):
                    kept += 1
                    print('  skip %s - it has answers on it, --force will not touch those'
                          % os.path.basename(p))
                    continue
            os.makedirs(ANSWERS, exist_ok=True)
            with open(p, 'w', encoding='utf-8') as fh:
                fh.write(template(d.isoformat()))
            made += 1
        print('created %d sheet(s)' % made)
        if kept:
            print('left %d alone (already exist)' % kept)
        if not made and not kept:
            sys.exit('nothing to create')

    if not os.path.isdir(ANSWERS):
        sys.exit('no answers/ folder - run with --new')
    files = sorted(f for f in os.listdir(ANSWERS) if f.endswith('.txt'))
    total_e = total_w = 0
    counts = {'EMPTY': 0, 'PARTIAL': 0, 'READY': 0}
    answers = 0
    for f in files:
        p = os.path.join(ANSWERS, f)
        errs, warns = validate(p, strict)
        qs, _, _ = parse(p)
        filled = sum(1 for q in qs if q['q'])
        # Count ANSWERS, not characters. len(e) here summed the length of every
        # answer string, so a sheet of 713 short answers reported 7391.
        n_ans = sum(1 for q in qs for v in q['r'].values() for e in v)
        answers += n_ans
        state = 'EMPTY' if filled == 0 else ('READY' if filled == len(qs) else 'PARTIAL')
        counts[state] += 1
        total_e += len(errs)
        total_w += len(warns)
        mark = 'ok ' if not errs else 'ERR'
        print('  %s %-16s %-8s %d/%d questions, %d answers'
              % (mark, f[:-4], state, filled, QUESTIONS_PER_SHEET, n_ans))
        for e in errs:
            print('       ! %s' % e)
        for w in warns:
            print('       ~ %s' % w)

    window = {d.isoformat() for d in dates()}
    missing = [d.isoformat() for d in dates()
               if not os.path.exists(os.path.join(ANSWERS, d.isoformat() + '.txt'))]
    ahead = sorted(f[:-4] for f in files if f[:-4] not in window)
    print('\n%d sheets: %d empty, %d partial, %d ready - %d answers total'
          % (len(files), counts['EMPTY'], counts['PARTIAL'], counts['READY'], answers))
    if missing:
        print('missing dates in the default window: %s' % ', '.join(missing))
    if ahead:
        # Not a problem. The game fetches answers/<today>.txt and plays
        # whatever is there, so a sheet queued years out works exactly like
        # one for today.
        print('%d sheet(s) queued beyond the default window: %s'
              % (len(ahead), ', '.join(ahead)))
    print('%d error(s), %d warning(s)' % (total_e, total_w))
    sys.exit(1 if total_e else 0)


if __name__ == '__main__':
    main()
