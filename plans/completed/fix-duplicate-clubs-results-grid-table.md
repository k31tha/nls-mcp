# Plan: Duplicate club rows in `pyramid-wikipedia-clubs.csv` from head-to-head results grids

## Background — root cause (diagnosed via live Wikipedia HTML + data inspection)

After the `fix-wiki-only-special-char-matching` fix landed, re-running
`pnpm pyramid-wikipedia-clubs` produces duplicate rows for the same
(`PyramidId`, club) pair — e.g. **Bearsted** appears three times, identically,
under `Southern Counties East Football League Premier Division`. This is not
caused by the matching-fix from the previous plan (URL/name folding only
changes *whether* a match is found, never how many wiki rows are emitted) —
it's a continuation of the same class of bug as
`plans/completed/fix-invalid-first-club-extraction.md`, surfacing in a table
shape that fix didn't anticipate.

Counting duplicate (`PyramidId`, `WikiClubName`) pairs in the current CSV: 69
distinct pairs appear more than once (93 extra rows across 1101 total).
Isolating which leagues have inflated row counts confirms exactly four —
the same four flagged as "same symptom" in the original extraction-bug plan:

| PyramidId | League | Rows (expected ~20) |
|---|---|---|
| 1135 | Southern Counties East FL Premier Division | 55 |
| 1162 | Southern Counties East FL Division One | 53 |
| 1160 | South West Peninsula FL Premier Division East | 35 |
| 1179 | South West Peninsula FL Premier Division West | 35 |

Fetching the live `2026–27 Southern Counties East Football League` article
and inspecting the `Premier_Division` section's HTML (scoped to exactly the
range `extractWikipediaSection` walks — confirmed by the section's own
opening/closing tags) shows **two** `table.wikitable`-classed tables inside
it, not one:

1. The real standings table (`League_Table` h3 subsection) — rendered by the
   `{{#invoke:Sports table}}` module, immediately preceded by
   `<span class="anchor" id="sports-table-Premier_Division">`.
2. A **head-to-head results grid** (`Results_Table` h3 subsection) —
   rendered by a *different* module, `{{#invoke:sports results}}`, as
   `<table class="wikitable plainrowheaders">`. This is an N×N match matrix:
   every club is a row header (full display name, linked — e.g. `Bearsted`)
   *and* a column header (abbreviated code, e.g. `BEA`, sometimes also
   linked). Confirmed directly from the page's wikitext parameters
   (`team2=BEA`, `name_BEA = [[Bearsted F.C.|Bearsted]]`, ...).

`extractWikipediaSection`'s current table filter (from the prior fix) only
excludes `class="infobox"` and `role="presentation"` — a blocklist aimed at
the two specific non-club tables found in that investigation's two repro
cases (Hellenic, North West Counties). The results grid carries neither
marker — it's a *third*, legitimate-looking `table.wikitable` that the
blocklist was never built to catch, so every row in it is scanned as if it
were a club-standings row, producing one extra "club" entry per grid row
(the row-header club) on top of the real standings row for the same club.
Hellenic and North West Counties don't have a `Results_Table` subsection,
which is why the original two repro cases didn't surface this.

The real standings table carries a marker the results grid does not:
`<span class="anchor" id="sports-table-{sectionId}">` immediately precedes
it (confirmed present for `Premier_Division` and `First_Division` on this
page, and for Hellenic's `Premier_Division` from the prior investigation).
This is emitted specifically by the `{{#invoke:Sports table}}` module — the
canonical marker of "this is the actual club standings table" — and the
results grid has no equivalent anchor.

This also has an operational consequence beyond noisy output: the
duplication reaches `WIKI_ONLY` rows too (e.g. `Hayle`, `Chislehurst Glebe`,
`Petts Wood & Holmesdale` each appear twice as `WIKI_ONLY`), so
`--add-wiki-only` would attempt to process the same new club twice
(its pre-`AddClub` `ClubSearch` check should catch the second attempt after
the first succeeds, but this is wasted work and risks a race/partial-failure
duplicate).

## Phase 1: Fix — prefer the anchored standings table over any wikitable in scope

### What to build

In `extractWikipediaSection` (`src/lib/generic/html-extract.ts`), when a
`<span class="anchor" id="sports-table-{sectionId}">` marker is present
within the section's scope, extract clubs from *only* the `table.wikitable`
that immediately follows that anchor (mirroring the `id="Premier_Division"`
→ `id="sports-table-Premier_Division"` naming: the anchor's id is
`sports-table-` + the section id passed in). Keep the current broader
scan (all in-scope tables minus `infobox`/`role="presentation"`) as a
fallback for section HTML that has no such anchor, so leagues/articles using
an older or different table template aren't regressed.

Verify against live HTML for the two newly-identified repro leagues below,
and re-confirm the original two repro cases
(`plans/completed/fix-invalid-first-club-extraction.md`) still pass, since
both fixes live in the same function.

**Route to**: `bugfix` sub-agent (branch `fix/duplicate-clubs-results-grid-table`,
changes via PR — never commit to main)
**Input**: `src/lib/generic/html-extract.ts` (`extractWikipediaSection`);
repro cases:
- `https://en.wikipedia.org/wiki/2026–27_Southern_Counties_East_Football_League#Premier_Division`
  (`Results_Table` head-to-head grid duplicates every club)
- `https://en.wikipedia.org/wiki/2026–27_South_West_Peninsula_Football_League`
  (same symptom, Premier Division East/West)

### Acceptance criteria

- [ ] Root cause stated in one sentence before the fix is written
- [ ] Re-running extraction for Southern Counties East Premier Division
      yields one row per club (~20), not 55
- [ ] Re-running extraction for Southern Counties East Division One,
      South West Peninsula Premier Division East and West are similarly
      corrected (row count matches real team count, no `WIKI_ONLY`
      duplicates)
- [ ] The two original repro cases (Hellenic nav-arrow, North West Counties
      locmap) still resolve correctly — no regression on the prior fix
- [ ] Leagues/sections with no `sports-table-` anchor still extract clubs
      correctly via the fallback path (no regression for the general case)
- [ ] `pnpm build` and `pnpm test` pass

## Phase 2: Tests — regression coverage for the anchored-table preference

### What to build

Extend `src/lib/generic/html-extract.test.ts` with a fixture section
containing *two* `table.wikitable`s — a head-to-head grid (each club as
both a row and column link, no anchor) followed by or preceding the real
standings table marked with `<span class="anchor" id="sports-table-{id}">`
— and assert extraction returns each club exactly once, from the anchored
table only. Also cover the fallback: a section with a plain `table.wikitable`
and no anchor still extracts normally (unchanged behavior).

**Route to**: `test` sub-agent
**Dependency**: Phase 1 first.

### Acceptance criteria

- [ ] Anchored-table fixture asserts no duplicate club names in `clubs`
- [ ] No-anchor fallback fixture still extracts clubs correctly
- [ ] Existing `extractWikipediaSection` tests still pass
- [ ] `pnpm test` passes

## Phase 3: Code improvement

Review the Phase 1–2 diff for readability, performance, and best-practice
issues (e.g. clarity of the anchor-lookup vs. fallback branching, avoiding
redundant table walks).

**Route to**: `code-improver` sub-agent

### Acceptance criteria

- [ ] No unaddressed issues; `pnpm test` still passes

## Phase 4: Code review

Correctness gate on the final diff — `extractWikipediaSection` is shared by
`pyramid-wikipedia`, `pyramid-wikipedia-clubs`, `wikipedia-club-check`, and
the MCP tools, so this table-selection change ripples across all of them
(same blast radius noted in the original extraction-bug plan). All
blocking/major issues resolved before the PR is raised.

**Route to**: `code-reviewer` sub-agent

### Acceptance criteria

- [ ] No blocking or major issues outstanding
- [ ] PR raised from `fix/duplicate-clubs-results-grid-table`
