# Plan: Garbage `FirstClub` values in `pyramid-wikipedia.csv`

## Background — root cause (already diagnosed)

Running `pnpm pyramid-wikipedia -- --season 2026-27` produces rows where
`FirstClub` is not a club name at all:

- **Hellenic Football League Premier Division** (row 21) →
  `FirstClub` = `← 2025–26 2027–28 →` (also rows 27, 36, 42, 43: Southern
  Counties East Premier Division / Div One, Hellenic Division One, both South
  West Peninsula divisions — same symptom)
- **North West Counties Football League Premier Division** (row 23) →
  `FirstClub` = a multi-KB blob starting with `.mw-parser-output .locmap
  .od{position:absolute}…` followed by a run-on string of club names and
  ending `…Locations of the 2026–27 North West Counties Football League
  Premier Division teams` (also rows 38, 39: North West Counties Division One
  North/South — same symptom)

Both are caused by `extractWikipediaSection` in
`src/lib/generic/html-extract.ts:98-125`, which scopes correctly to the
league's section but then does `node.find("table tr")` over **every**
`<table>` inside that scope, with no filter for what kind of table it is:

```ts
node.find("table tr").each((_, row) => {
  ...
  const clubCell = $(row).find("td, th").filter((_, cell) => $(cell).find("a").length > 0).first();
  ...
  const name = clubCell.text().trim();
  ...
});
```

Two distinct non-club tables fall through this filter and win because they
appear before or alongside the real clubs wikitable in document order:

1. **Season-navigator template** (`← 2025–26 2027–28 →`) — Wikipedia season
   articles render a prev/current/next-season nav box as a small table
   immediately under the division heading, before the clubs table. Its cells
   contain `<a>` links (to the adjacent season articles), so it passes the
   "has a link" filter and its row becomes `clubs[0]`.
2. **Location map** (the CSS/club-name blob) — the "teams by location" map is
   itself built as a table for CSS positioning (`.locmap` div layout). Its
   cells contain an inline `<style>` block plus many absolutely-positioned
   pin-label `<div>`s (one per club, several with links). Cheerio's
   `.text()` — like DOM `textContent` — walks into `<style>` and concatenates
   every descendant text node with no separators, producing the CSS-then-
   run-on-names-then-caption blob seen in the CSV.

Neither table is a real "clubs list" table (`table.wikitable`), which is the
structural marker the real data table has and these two do not.

## Phase 1: Fix — scope table extraction to real clubs wikitables

### What to build

In `extractWikipediaSection` (`src/lib/generic/html-extract.ts:98-125`),
restrict the row-scraping loop to actual data tables rather than every
`<table>` in scope — e.g. `node.find("table.wikitable tr")` — so navbox and
locmap layout tables are never considered. Confirm this doesn't regress the
`tableRows` collection (used elsewhere) or legitimate leagues whose clubs
table currently lacks a `wikitable` class, if any exist — check by running
the script against a sample of leagues after the fix.

If some legitimate club tables genuinely aren't `class="wikitable"`, an
alternative/additional guard is acceptable: skip tables containing a
`<style>` element or matching known non-data wrappers (e.g. `.locmap`,
`.navbox`), and strip `<style>`/`<script>` descendants before calling
`.text()` on any cell. Pick whichever combination actually resolves both
reproduction cases below without dropping legitimate rows — investigate
against live Wikipedia HTML before deciding.

**Route to**: `bugfix` sub-agent (branch `fix/invalid-first-club-extraction`,
changes via PR — never commit to main)
**Input**: `src/lib/generic/html-extract.ts:98-128` (`extractWikipediaSection`);
reproduction cases:
- `https://en.wikipedia.org/wiki/2026–27_Hellenic_Football_League#Premier_Division`
- `https://en.wikipedia.org/wiki/2026–27_North_West_Counties_Football_League#Stadia_and_locations`

### Acceptance criteria

- [ ] Root cause stated in one sentence before the fix is written
- [ ] `FirstClub` for the Hellenic Premier Division section is a real club
      name, not `← 2025–26 2027–28 →`
- [ ] `FirstClub` for the North West Counties Premier Division section is a
      real club name, not the CSS/locmap blob
- [ ] Re-running `pnpm pyramid-wikipedia -- --season 2026-27` shows no
      `FirstClub` value containing `mw-parser-output`, `position:absolute`,
      or a leading `←`/`→` arrow across any row
- [ ] Club counts for previously-correct rows are unchanged (no regression)
- [ ] `pnpm build` and `pnpm test` pass

## Phase 2: Tests — regression coverage for both non-club table shapes

### What to build

Extend `src/lib/generic/html-extract.test.ts` with fixture HTML for both
cases:
1. A section whose first table is a prev/next season navigator (link-bearing
   cells, no `wikitable` class) followed by a real `table.wikitable` of
   clubs — assert `clubs[0]` is the first real club, not the nav text.
2. A section containing a `.locmap`-style table with an embedded `<style>`
   block and pin-label divs, followed or preceded by the real clubs table —
   assert extracted club names never include CSS text or concatenated
   run-on labels.

**Route to**: `test` sub-agent
**Dependency**: Phase 1 first.

### Acceptance criteria

- [ ] Both fixture shapes covered with assertions on `clubs[0].name`
- [ ] Existing `extractWikipediaSection` tests still pass
- [ ] `pnpm test` passes

## Phase 3: Code improvement

Review the Phase 1–2 diff for readability, performance, and best-practice
issues (e.g. selector clarity, avoiding repeated `.find()` walks).

**Route to**: `code-improver` sub-agent

### Acceptance criteria

- [ ] No unaddressed issues; `pnpm test` still passes

## Phase 4: Code review

Correctness gate on the final diff — `extractWikipediaSection` is shared by
`pyramid-wikipedia`, `pyramid-wikipedia-clubs`, `wikipedia-club-check`, and
the MCP tools, so a table-scoping change ripples across all of them. All
blocking/major issues resolved before the PR is raised.

**Route to**: `code-reviewer` sub-agent

### Acceptance criteria

- [ ] No blocking or major issues outstanding
- [ ] PR raised from `fix/invalid-first-club-extraction`
