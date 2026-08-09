# Plan: False `WIKI_ONLY` status for clubs whose name/URL contains `&` or an apostrophe

## Background — root cause (diagnosed via code + data inspection)

`pnpm pyramid-wikipedia-clubs` reports many clubs as `WIKI_ONLY` (no NLS match
found) even though a real NLS club almost certainly already exists — e.g.
**Dagenham & Redbridge** (`pyramid-wikipedia-clubs.csv` row: `PyramidId
1084, National League South, Step 2, WikiClubName "Dagenham & Redbridge",
WikiClubUrl https://en.wikipedia.org/wiki/Dagenham_&_Redbridge_F.C., Status
WIKI_ONLY`). This isn't isolated: of the 80 `WIKI_ONLY` rows in the current
checked-in CSV, 37 (46%) have an `&` or an apostrophe in the club name
(Hampton & Richmond Borough, Bishop's Stortford, Walton & Hersham, King's
Lynn Town, AFC Rushden & Diamonds, ...) — a heavily disproportionate share
for what should be a fairly even split between genuinely-new and
already-matched clubs.

`matchNlsClub` (`src/scripts/pyramid-wikipedia-clubs.ts:241-276`) matches a
Wikipedia club against NLS by exact URL, then exact name, then a couple of
"F.C./A.F.C." suffix-stripped fallbacks — but none of these steps normalize
`&` vs `and`, or straight vs curly apostrophes, before comparing strings.

The codebase already knows NLS's naming convention differs from Wikipedia's
here: `normalizeClubName` (`pyramid-wikipedia-clubs.ts:229-231`) rewrites
`&` → `and` (e.g. `Dagenham & Redbridge` → `Dagenham and Redbridge`) — but
it's called in exactly one place, `addWikiOnlyClubs` (line 510), when
*creating* a new NLS club from a wiki-only match. It is never applied on the
*matching* side (`matchNlsClub`), and there is no equivalent handling for
apostrophe/quote variants anywhere in the file. So if NLS already has "Dagenham
and Redbridge" on file (name and/or wiki-link recorded using NLS's own
convention), `matchNlsClub` compares it byte-for-byte against Wikipedia's
"Dagenham & Redbridge" / `..._&_...` URL, finds no exact match at any of the
four fallback steps, and reports `WIKI_ONLY` — a false negative.

This isn't just a cosmetic reporting bug: `--add-wiki-only` acts on
`WIKI_ONLY` rows to create new NLS clubs via `AddClub`. A false `WIKI_ONLY`
for a club that already exists risks creating a **duplicate** club record.

Wikipedia's own HTML is not the source of the discrepancy — the anchor href
is served as `&amp;` per HTML spec and Cheerio correctly decodes it to a
literal `&` on extraction (confirmed against the live `2026–27 National
League` article; `WikiClubName`/`WikiClubUrl` in the CSV both show a clean,
correctly-decoded `&`). The mismatch is specifically between Wikipedia's
raw article-title punctuation and however NLS's existing club records
represent the same punctuation.

## Phase 1: Confirm hypothesis against live NLS data, then fix matching

### What to build

First, confirm the hypothesis against real NLS data (not just the checked-in
CSV, which may be stale): look up "Dagenham & Redbridge" (or the closest
NLS match, e.g. searching `ClubSearch` for "Dagenham") and at least one
apostrophe example (e.g. "Bishop's Stortford" or "King's Lynn Town") via the
NLS API, and confirm their stored `ClubName` / wiki social URL use a
different representation of the `&`/apostrophe than Wikipedia's. State the
confirmed root cause in one sentence before changing code.

Then fix `matchNlsClub` (and its lookup-index construction at
`pyramid-wikipedia-clubs.ts:361-384`) so both sides of every comparison are
normalized through the same punctuation-folding step before matching:

- Fold `&` ↔ `and` — reuse/extend the existing `normalizeClubName` (or
  factor its `&`-folding into a shared helper used by both the "create new
  club" path and the "match existing club" path, so the two can never drift
  apart again).
- Fold straight vs curly quote/apostrophe variants (`'`, `’`, `‘`) to one
  canonical form before name comparisons.
- Apply the equivalent folding to URL-based matching too (`normalizeUrl` /
  `stripFCPatterns` / the `allByUrl` / `allByStrippedUrl` index keys), since
  NLS's stored wiki-link value may encode the same substitution as the name.

Keep exact-match-first behavior — only fall back to the folded comparison
when the raw exact match fails, so already-correct exact matches are
untouched and take priority (avoids the folded comparison accidentally
collapsing two distinct real clubs that happen to differ only by `&` vs
`and`, if such a pair exists).

**Route to**: `bugfix` sub-agent (branch `fix/wiki-only-special-char-matching`,
changes via PR — never commit to main)
**Input**: `src/scripts/pyramid-wikipedia-clubs.ts:229-276` (`normalizeClubName`,
`matchNlsClub`) and `:361-384` (index construction); repro case: "Dagenham &
Redbridge" (`PyramidId 1084`, National League South, step 2); NLS `ClubSearch`
API for live confirmation.

### Acceptance criteria

- [ ] Root cause confirmed against live NLS data and stated in one sentence
      before the fix is written
- [ ] Re-running `pnpm pyramid-wikipedia-clubs` reports "Dagenham & Redbridge"
      (and the apostrophe example checked in Phase 1) as `MATCHED`,
      `MATCHED_WRONG_LEAGUE`, or `MATCHED_UNASSIGNED` — not `WIKI_ONLY` —
      assuming the live lookup confirms they already exist in NLS
- [ ] Clubs that are genuinely absent from NLS still correctly report
      `WIKI_ONLY` (no over-matching regression)
- [ ] Exact matches (identical `&`/apostrophe representation on both sides)
      are unaffected — still matched via the existing exact-match step first
- [ ] `pnpm build` and `pnpm test` pass

## Phase 2: Tests — regression coverage for punctuation-folded matching

### What to build

Export `matchNlsClub` (and the new shared folding helper, if factored out)
from `src/scripts/pyramid-wikipedia-clubs.ts`, matching the existing
`selectWrongLeagueFixes` export convention. Extend
`src/scripts/pyramid-wikipedia-clubs.test.ts` with cases for:

1. Wiki name `"Dagenham & Redbridge"` matches an NLS club named `"Dagenham
   and Redbridge"` (or whatever the live-confirmed real NLS representation
   turns out to be from Phase 1).
2. Wiki name with a straight apostrophe (`"Bishop's Stortford"`) matches an
   NLS club using a curly apostrophe (`"Bishop’s Stortford"`), and vice
   versa.
3. A wiki URL containing `&` matches an NLS-stored wiki URL where `&` was
   folded to `and` (or whatever the live data shows).
4. A genuinely unmatched club (no NLS record under any folding) still
   returns `undefined` / `WIKI_ONLY`.
5. Two NLS clubs that differ only by `&` vs `and` (if this scenario is
   plausible) do not get collapsed into a false match — exact match still
   wins when available.

**Route to**: `test` sub-agent
**Dependency**: Phase 1 first.

### Acceptance criteria

- [ ] All fixture cases above covered with assertions on match result and
      resulting `Status`
- [ ] Existing `selectWrongLeagueFixes` tests still pass
- [ ] `pnpm test` passes

## Phase 3: Code improvement

Review the Phase 1–2 diff for readability, performance, and best-practice
issues (e.g. avoid duplicating the folding logic between the name and URL
paths, keep the shared helper's contract clear given it's now used on both
the "create" and "match" sides).

**Route to**: `code-improver` sub-agent

### Acceptance criteria

- [ ] No unaddressed issues; `pnpm test` still passes

## Phase 4: Code review

Correctness gate on the final diff — `matchNlsClub` drives both the report
CSV and the `--add-wiki-only` / `--fix-wrong-league` write paths, so a
false match (as well as a continued false negative) has real consequences:
under-matching risks duplicate club creation, over-matching risks silently
merging two distinct clubs. All blocking/major issues resolved before the
PR is raised.

**Route to**: `code-reviewer` sub-agent

### Acceptance criteria

- [ ] No blocking or major issues outstanding
- [ ] PR raised from `fix/wiki-only-special-char-matching`
