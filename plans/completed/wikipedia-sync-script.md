# Plan: `wikipedia-sync` — store Wikipedia pages for leagues, clubs and seasons in the NLS WikiPageApi

## Background

NLS has a WikiPageApi (`v3/WikiPageApi/WikiPages`) and `src/lib/nls/wiki.ts` wraps it:
`getWikiPage`, `createWikiPage`, `updateWikiPage`, `getOrCreateWikiPage(name, wikipediaName, { refresh })`.
`src/scripts/wiki.ts` is a single-page CLI over it.

Nothing populates it in bulk. The only bulk Wikipedia downloads today are read-only comparisons
(`pyramid-wikipedia`, `pyramid-wikipedia-clubs`, `wikipedia-club-check`), and they keep nothing.

**Goal:** one local script that downloads the Wikipedia article for every league, every club and each
league's season article, stores them through the WikiPageApi, and can be re-run on a schedule so that
only pages that changed on Wikipedia are re-downloaded.

Runs locally (CLI, `pnpm wikipedia-sync`). It is not an MCP tool and is not deployed.

## What is already in the WikiPage table

Observed from queries run against the live table (not from the API docs).

**Columns:** `WikiPageID`, `WikiPageName`, `WikiContent`, `CreatedDate`, `ModifiedDate`. There is no metadata column.
`CreatedDate` was NULL on both rows inspected; `ModifiedDate` was NULL on one and Feb 2025 on the other. Dates cannot drive a refresh.

**Content:** the full rendered page from `https://en.wikipedia.org/wiki/<title>` (site chrome, menus and scripts included),
not the Parsoid HTML that `getOrCreateWikiPage` fetches with `fetchWikipediaHtml`. So the existing rows were written by another path.
The page script embeds the revision, for example `"wgRevisionId":1263910834` and `"wgCurRevisionId"`, plus a
`<link rel="canonical">`. The Wikipedia revision can be read back from stored content.

**Names:** plain Wikipedia titles with underscores, for example `National_League_North`, `Isthmian_League`, `FC_Halifax_Town`.

**23 rows at the time of inspection** — about 20 leagues, two Hellenic season pages (`2017–18_…`, `2024–25_…`) and one club.
Most of the 51 leagues, every season after 2024–25 and nearly all clubs are not stored.

| Size (characters) | Rows |
|---|---|
| Smallest real page | 106,149 (`South_West_Peninsula_League`) |
| Typical league | 140,000–300,000 |
| Largest | 363,435 (`Southern_Football_League`) |
| Club | 330,732 (`FC_Halifax_Town`) |

So the API and column already accept pages of at least ~360K characters. Nothing larger has been tried. The column type is unknown;
`LEN` counts characters, so `nvarchar` would take twice that in bytes.

**Three problems in the existing data**

1. **A broken row:** `National_League_(division)` holds 4 characters. A failed or empty result was stored as content.
2. **Duplicates from dash style:** `2024–25_Hellenic_Football_League` (217,028) and `2024-25_Hellenic_Football_League` (217,425) are the
   same article stored twice under en-dash and hyphen titles.
3. **Redirect titles:** `FC_Halifax_Town` is stored under the title from the club's link. `nls-2025-nodejs` elsewhere uses
   `F.C._Halifax_Town`, so the stored title is probably a Wikipedia redirect. Not verified.

## Page names: use the value NLS already holds

The stored name is the Wikipedia title that NLS already has, with no prefix and no URL part. This matches the existing rows, keeps
`/wikipage/:name` and `get_wiki_page` working, and needs no mapping table.

| Scope | Source | Stored name |
|---|---|---|
| `leagues` | `wikipedia` on each `v3/PyramidApi/Pyramids` record (active leagues). `wikiPageSection` is not used: 43 of 51 values are stale selectors | the value as is |
| `clubs` | `ClubWikiLink` from `v2/ClubApi/ClubFullDetailByGuid/{guid}` for each club in `ClubList` | the title after `/wiki/` |
| `seasons` | No NLS value. Resolved with the existing `pyramid-wikipedia` logic (title patterns, redirects, previous-season rewrite fallback) | canonical en-dash title, for example `2026–27_National_League` |

- Reuse `wikipediaTitleFromInput` (`src/lib/nls/wikipedia.ts`) for club links. It takes the path after `/wiki/` and decodes it
  (`%E2%80%93` → `–`, matching how the table stores it). A `#fragment` is not part of the path, so it is dropped. Do not write a second parser.
- Keep underscores. Do not turn them into spaces.
- Links with a query string or on `en.m.wikipedia.org` may exist. A dry run lists every link whose parsed title looks odd.
  Clubs with no link are skipped and counted.
- Two NLS items pointing at the same title share one row. Dedupe by stored name before downloading.
- **Redirects:** the stored name stays the NLS value. The script records the canonical title Wikipedia resolved to, so clubs whose
  NLS link is a redirect can be reported. It does not rename rows.
- **Seasons are keyed by article, not by league.** National League North and South share one season article
  (`2024–25_National_League`, reached as `#National_League_North`), so one row serves both. Season names are always normalised to the en dash
  so hyphen and en-dash forms cannot create two rows.

## Content to store

Store the same thing the existing rows hold: the rendered `/wiki/<title>` page (`fetchWikipediaPageHtml`), not the Parsoid HTML, so
existing readers see one format. The new sync needs its own write path; `getOrCreateWikiPage` fetches Parsoid HTML and refreshes unconditionally,
so it is not used. Open question for Phase 1: confirm that the existing readers (`nls-2025-nodejs` `getWikiPage`, the NLS site) expect this format.

**Content guard.** A page is stored only if it passes all of these, otherwise it is reported as a failure and nothing is written:
- HTTP status is OK (a 429 or error body is never stored as content);
- length is at least `--min-length` (default 20,000 characters; the smallest real page seen is 106,149);
- it contains the revision marker (`"wgRevisionId"`) and `mw-parser-output`.

Existing rows that fail the same test (such as the 4-character `National_League_(division)`) are treated as needing a re-download.

**Storage size.** Leagues are small: 51 × ~200K ≈ 10 MB. Clubs add roughly 250 MB per 1,000 clubs. The number of clubs with a Wikipedia link
is not known yet. Phase 1 counts them; if the total is too large, stripping the page chrome and scripts before storing is a separate plan,
because it changes what existing readers receive.

## Season handling

- `--season <YYYY-YY>` (hyphen form, as the other scripts take it).
- When absent, default from today's date: on or after 1 July → `<year>-<yy+1>`, before 1 July → `<year-1>-<yy>`.
  Computed in UTC so the rollover does not depend on the machine's time zone. On 2026-12-14 this gives `2026-27`.
- New exported `defaultSeason(now = new Date())` so the rollover is unit-testable. A separate small change makes the other scripts that
  hard-code `2025-26` (`pyramid-wikipedia`, `pyramid-wikipedia-clubs`) use it.
- Reuse `SEASON_VARIANTS`, `previousSeasonVariants`, `rewriteSeasonInUrl` and `rewritePreviousSeasonLink` from `pyramid-wikipedia.ts`
  by moving them to `src/lib/nls/season.ts` (the script re-imports them; its tests must still pass).
- Between July and August next season's article may not exist or may be a stub. Reuse the previous-season fallback and record the season
  actually fetched in the sync report. The stored name is the canonical title of the article actually fetched, so a fallback is never stored
  under the wrong season.
- Lower-step leagues often have no season article. "Not found" is a normal outcome, counted in the summary, not an error.

## Refresh: only re-download what changed

- The Wikipedia revision of a stored page is read from its own content (`wgRevisionId`). There is no metadata column to add and no comment to prepend.
- Reading it from NLS means downloading the stored page (~200K each). To avoid that on every run, the script keeps a local state file
  (`wikipedia-sync-state.json`, gitignored) mapping stored name → { revision id, canonical title, fetched at, season fetched }.
  If the file is missing it is rebuilt from the stored content, leagues first. Rebuilding for clubs is optional (`--rebuild-clubs`).
- Each run asks the Wikipedia Action API for the current revision ids of all titles in scope in batches of up to 50
  (`action=query&prop=revisions&rvprop=ids&titles=A|B|…&redirects=1`) and downloads only pages whose revision differs from the state file,
  that are missing from NLS, or that fail the content guard.
- `--force` re-downloads everything in scope.
- Resolved season titles are kept in the same state file so title discovery is not repeated.

## Politeness and safety

- `User-Agent` identifying the tool with a contact address read from an env var (`WIKIPEDIA_CONTACT`). No address is hard-coded.
- Requests run sequentially with a configurable delay (default 1 s). Back off and retry on 429 and 5xx, honouring `Retry-After`.
- Resumable: pages already up to date are skipped, so a rerun after a failure continues where it stopped.
- `--dry-run` prints what would be created, updated or skipped and writes nothing to NLS. It is the default for the first run.
- `--league <wikipedia title>` and `--club <title>` restrict a run to one item, so the first real write can be a single page.
- Writes go to **production** NLS data and the write endpoints have no authentication, so the script prints the target base URL and the
  number of writes before starting and requires `--yes` to write more than N pages (default 10).
- Per-page failures are collected and listed at the end; the process exits non-zero if any failed. One bad page never stops the run.

## Licence

Wikipedia text is CC BY-SA. The stored page already contains its canonical link and revision. Note in the script's usage text that any NLS page
that displays this content needs attribution.

## Implementation phases

### Phase 1 — Analysis (read-only)
- Check the WikiPageApi shape in `docs/NLS.yaml` and `WikiPageSchema`: column type for `WikiContent`, any size limit, whether a POST sets `ModifiedDate`.
  Try one page larger than 363K characters in dry run or against a non-production base URL.
- Confirm what format existing readers expect (rendered `/wiki/` page vs Parsoid).
- Count the clubs that have a `ClubWikiLink` and estimate total storage; list links whose parsed title looks odd (query strings, mobile domain, other languages).
- List the redirect titles among leagues and clubs (compare the NLS title with the canonical title returned by the Action API).
- Confirm the Action API revision query works with disambiguation suffixes and redirects.
- Output: a short note appended to this plan. Stop and ask if the content size or the storage total is a problem.

### Phase 2 — Shared modules
- `src/lib/nls/season.ts`: `defaultSeason`, `seasonVariants`, `previousSeasonVariants`, `rewriteSeasonInUrl`, `normaliseSeasonTitle` (hyphen → en dash).
- `src/lib/nls/wikipedia.ts`: `fetchWikipediaRevisionIds(titles[])` (batched Action API call), a fetch wrapper that sets the `User-Agent`, delay
  and 429 backoff, and `readRevisionId(html)` for the stored content.
- A content-guard function: `checkWikipediaContent(html, { minLength })`.

### Phase 3 — The script
- `src/scripts/wikipedia-sync.ts` and a `wikipedia-sync` entry in `package.json`.
- Args: `--scope leagues|clubs|seasons|all`, `--season`, `--league`, `--club`, `--force`, `--dry-run`, `--yes`, `--delay-ms`,
  `--min-length`, `--rebuild-clubs`, `--debug`.
- `parseArgs` and the planning step (what to create, update or skip) are exported pure functions, following `plans/script-testability.md`,
  so they are testable without the network.

### Phase 4 — Tests
- `defaultSeason`: 30 Jun vs 1 Jul, 31 Dec, 1 Jan and the year boundary, with fixed dates.
- Season names: a hyphen title and an en-dash title give one stored name; the previous-season fallback reports the season actually fetched;
  National League North and South resolve to one article.
- Names: a club URL becomes the title after `/wiki/` (percent-encoding decoded, fragment dropped, underscores kept); a pyramid `wikipedia` value is used as is.
- Content guard: a 4-character body, a 429 body and a page without `wgRevisionId` are rejected and nothing is written; an existing tiny row is planned as an update.
- Planning: unchanged revision → skip; changed → update; missing → create; `--force`; scope and single-item filters; two NLS items with one title → one download.
- Revision batching splits 120 titles into 3 requests of at most 50; the state file is rebuilt from stored content when missing.
- 429 handling with a mocked `fetch`; a per-page failure does not stop the run and gives a non-zero exit code.
- No test calls the network or the NLS API.

### Phase 5 — Code improvement and review
Readability pass, then a correctness review. Blocking issues are fixed before the plan is complete.

## Acceptance criteria
- [x] `pnpm wikipedia-sync --dry-run` for all scopes lists pages to create/update/skip and makes no writes to NLS
- [x] Stored names equal the NLS values with no prefix (club URLs reduced to the title); no `league-` or `club-` names are created
- [ ] `pnpm wikipedia-sync --scope leagues --league National_League_(division) --yes` replaces the 4-character row with a full page
- [x] A season fetched as `2024-25_Hellenic_Football_League` and as `2024–25_Hellenic_Football_League` results in one row
- [ ] `--scope leagues --league <one> --yes` writes exactly one page, and a second run skips it as unchanged
- [x] A body that fails the content guard is never written
- [x] With no `--season`, the season is `2026-27` on 2026-12-14 and `2025-26` on 2026-06-30 (verified by test); `--season 2025-26` overrides it
- [x] A season fetched through the previous-season fallback is stored under the title actually fetched
- [x] A league with no season article is reported as "not found" and does not fail the run
- [x] Wikipedia requests carry the `User-Agent` and are spaced by the delay; a 429 is retried with backoff
- [x] `pnpm vitest run` passes and `pnpm tsc --noEmit` is clean

## Running it
Local only. For scheduling, a Windows Task Scheduler job runs `pnpm wikipedia-sync --scope all --yes` weekly.
Most runs should change nothing because of the revision check.

## Out of scope
- Stripping page chrome and scripts to cut storage (separate plan if Phase 1 shows the total is too large).
- Parsing the stored HTML into structured fields (founded, ground, league).
- Authentication for the NLS write endpoints (see `docs/NLS-API-AUTH.md`).
- Exposing the stored pages through new MCP tools.
- Renaming existing rows (for example merging the hyphen duplicate); the sync reports them, a manual cleanup removes them.

## Phase 1 findings (2026-12-14)

Read-only: GETs against production NLS and the Wikipedia Action API. Nothing was written.

- **API shape.** `docs/NLS.yaml` gives `WikiPageApiEntity` with `WikiPageID`, `WikiPageName`, `WikiContent` (GET, read-only), `WikiContentBase64` (write only), `CreatedDate`, `ModifiedDate`. It states no column type and no size limit. `createWikiPage` and `updateWikiPage` already send base64 content. Whether a POST sets `ModifiedDate` is not in the spec and was not tested.
- **Not tested: pages over 363K characters.** The only way to test is to write to production (the writes are unauthenticated and no non-production base URL is known). The ceiling stays unconfirmed. Phase 3 should therefore write one large page first (`--league`, `--yes`) and check it reads back intact.
- **Not confirmed: the format existing readers expect.** `nls-2025-nodejs` and the NLS site are not in this repo. The only evidence is that the stored rows are the rendered `/wiki/` page. Needs a human answer before Phase 3 writes anything.
- **Clubs.** `ClubList` returns 1,235 clubs: 1,159 active, 1,140 active with a pyramid. It has no wiki link, so the link needs one `ClubFullDetailByGuid` call per club. A sample of 60 active pyramid clubs (every 19th) gave 58 with `ClubWikiLink` (about 97%). All 58 matched `https://en.wikipedia.org/wiki/<title>`, with no query strings, mobile domain or other languages.
  Estimate: about 1,100 linked clubs × about 300K characters ≈ 330 MB, plus about 10 MB for leagues and seasons. If `WikiContent` is `nvarchar` it is about twice that on disk. Sample size is small, so treat as ±20%.
- **Redirects.** In a batch of 40 sampled club titles the Action API reported 4 redirects (10%): `Gresley F.C.` → `Gresley Rovers F.C.`, `Black Country Rangers F.C.` → `Birmingham OJM F.C.`, `F.C. Clacton` → `Clacton Town F.C.`, `Eastwood C.F.C.` → `Eastwood F.C.`. Expect roughly 100 redirect titles across all clubs. No title was missing.
- **Action API.** `prop=revisions&rvprop=ids&redirects=1` with 42 titles joined by `|` in one request worked, including titles with parentheses (`National_League_(division)`) and an en-dash season title. Redirects come back in `query.redirects` (from/to).
- **Decision needed before Phase 3.** The storage total (about 330 MB) is the plan's own trigger to "stop and ask". Choose: store the full pages as planned, or write the chrome-stripping plan first. Phase 2 (shared modules) does not depend on this.
- **Decision (2026-12-14):** store the full rendered pages as planned, about 330 MB for clubs. Chrome-stripping stays out of scope.

## Phase 3 notes (2026-12-14)

- `--yes` is what turns writes on; without it every run is a dry run (so the first run is always safe). The plan's "N pages before `--yes` is required" threshold is dropped: `--yes` is always required. `--dry-run` forces a dry run even with `--yes`.
- The season-link helpers (`findCurrentSeasonLink`, `rewritePreviousSeasonLink`, `parseWikiUrl`, `resolveHref`, `normalizeWikiTitle`) moved to `src/lib/nls/season-link.ts`; `pyramid-wikipedia.ts` delegates to them and its tests pass unchanged.
- Items with no state entry are looked up in NLS (a GET per page) to choose create vs update and to rebuild state. `--rebuild-clubs` only decides whether a club whose stored page is current is skipped (state rebuilt) or re-downloaded.
- Live dry runs: `--scope leagues` plans 1 create and 20 updates, including the 4-character `National_League_(division)` row; `--scope seasons --league Hellenic_Football_League` resolves `2026–27_Hellenic_Football_League`.
- Still to do in Phase 4: tests for `parseArgs`, `planSync`, `clubTitleFromLink`, `resolveSeasonArticle`, state load/save. No real write has been made, so the large-page and reader-format questions from Phase 1 remain open.

## Phase 5 notes (2026-12-14)

Improvement pass and correctness review of the script, done inline. Fixed:
- A season article found by the previous-season fallback was cached under the requested season, so a later run would never look for the real article. Only an article for the requested season is cached now.
- If reading a page from NLS failed, planning treated it as "not in NLS" and chose create. Such items are now left out of the plan and reported as failures.
- The redirect report compared titles with the disambiguation suffix stripped, hiding `Foo_(bar)` → `Foo`; it now compares the exact title.

Still unverified: the two acceptance criteria that need a real write (`--yes` on one league, then a second run skipping it), pages over 363K characters, and the format existing readers expect. The first real write should be a single page, then check it reads back.
