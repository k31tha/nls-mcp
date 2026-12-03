# Plan: Zod-validate responses of the five unvalidated NLS tools

> Source: `docs/CODEBASE.md` known gap "Unvalidated tool responses", which breaks the `CLAUDE.md` convention that every external response is validated with Zod.

## Scope

Five tools in `src/server/tools/nls-tools.ts` call `apiCall(url)` with no schema, so whatever the NLS API returns goes to the model unchecked:

| Tool | Endpoint | Response shape in `docs/NLS.yaml` |
|------|----------|-----------------------------------|
| `get_wiki_page` | `GET v3/WikiPageApi/WikiPages/{name}` | `WikiPageApiEntity` |
| `get_reference_data` | `GET v2/ReferenceDataApi/ReferenceData/` | **not in the spec** |
| `club_search` | `GET v1/ClubApi/ClubSearch/{term}` | path present, **no response schema** |
| `club_detail` | `GET v2/ClubApi/ClubFullDetail/{urlFriendlyName}` | **not in the spec** |
| `club_detail_by_guid` | `GET v2/ClubApi/ClubFullDetailByGuid/{guid}` | refers to `ClubFullDetails`, **which is never defined** |

## Architectural decisions

- **Use `.passthrough()`, not strict schemas.** These tools return the raw API JSON to the model. A plain `z.object` strips unknown keys, which would silently remove data (e.g. `Socials`, wiki links) from tool output. Every response schema is `.passthrough()`. It requires the fields callers rely on (IDs and names) and lets the rest through unchanged.
- **Require only identity fields.** Fields that `src/` code reads, or that identify the record, are required. Everything else is optional or nullable. The aim is to catch "this isn't the shape we expect" (an HTML error page, an empty object, a renamed field), not to describe every column.
- **Shared schemas live in `src/lib/nls/schemas.ts`** (new). Reuse and export what already exists instead of duplicating it:
  - `WikiPageSchema` (now private in `src/lib/nls/wiki.ts`), which validates `WikiContent` and is already proven against the live API;
  - `ClubSearchResultSchema` (now private in `src/lib/nls/club-clone.ts`).

  Both existing modules then import from `schemas.ts`.
- **The error model is unchanged.** `apiCall` already turns a `ZodError` into `isError: true` with `Error: API response failed validation — …`. No handler changes are needed beyond passing the schema.
- **Response shapes come from real data.** Three of the five shapes aren't in the spec, so they must come from real responses, captured once as trimmed test fixtures, not guessed.

## Dependencies and blockers

- **Phase 1 needs read-only access to the live NLS API** (five `GET` requests). If it isn't available, the undocumented shapes (`ReferenceData`, `ClubFullDetail`, `ClubFullDetails`) can't be pinned down and Phases 2–3 stall.
- **The spec disagrees with the code on wiki pages:** `WikiPageApiEntity` lists `WikiContentBase64`, but `wiki.ts` validates `WikiContent` (used for writes and reads). Phase 1's capture settles which field the GET actually returns. Phase 6 corrects the spec.
- Phases run in order: 1 → 2 → 3 → 4 → 5 → 6.

---

## Phase 1: Capture real response fixtures

**Sub-agent:** `test`

### What to build

Make one read-only `GET` per endpoint against the live NLS API, using a known club and wiki page. Save trimmed but structurally faithful responses as fixtures next to the tool tests, e.g. `src/server/tools/__fixtures__/<tool>.json`. Keep every key at every level; shorten long strings and arrays to one or two entries. Record which fields are ever `null`.

### Acceptance criteria

- [ ] One fixture per tool (five in total), from real responses, with no invented fields
- [ ] Fixtures contain no personal contact data beyond what NLS publishes publicly (e.g. replace `ContactEmailAddr` with a placeholder)
- [ ] Short note in the PR stating whether `WikiPages/{name}` returns `WikiContent` or `WikiContentBase64`
- [ ] No write endpoints called

---

## Phase 2: Failing tests for response validation

**Sub-agent:** `test`

### What to build

Extend `src/server/tools/nls-tools.test.ts`. For each of the five tools:
- replace the current minimal fixture (e.g. `{ ClubGuid, ClubName }`) with the Phase 1 fixture;
- add a test that a response missing a required identity field returns `isError: true` with `failed validation` in the text;
- add a test that a response with an extra unknown field returns it unchanged in `content[0].text` (passthrough).

The validation tests must fail before Phase 3. The success, HTTP-error and fetch-error tests that already exist must keep passing.

### Acceptance criteria

- [ ] Each of the five tools has a "rejects invalid shape" test and an "extra fields kept" test
- [ ] Existing success, HTTP-error and fetch-error tests use the Phase 1 fixtures and still pass
- [ ] The new validation tests fail against current `main`
- [ ] `fetch` stays stubbed, with no network calls in tests

---

## Phase 3: Add response schemas to the five tools

**Sub-agent:** `bugfix`

### What to build

Create `src/lib/nls/schemas.ts` with `.passthrough()` schemas built from the Phase 1 fixtures:
- `WikiPageSchema`, moved from `wiki.ts`, with its content field corrected if Phase 1 shows otherwise;
- `ReferenceDataSchema`;
- `ClubSearchResultsSchema`, moved from `club-clone.ts`;
- `ClubFullDetailSchema`, shared by `club_detail` and `club_detail_by_guid` if the fixtures show they return the same shape; otherwise two schemas.

Pass each schema as the third `apiCall` argument in `nls-tools.ts`, and change `wiki.ts` and `club-clone.ts` to import the moved schemas.

### Acceptance criteria

- [ ] All five tools pass a Zod schema to `apiCall`
- [ ] Every schema uses `.passthrough()`, and tool output for a valid response is byte-for-byte the API JSON
- [ ] `wiki.ts` and `club-clone.ts` import from `schemas.ts`, with no duplicate definitions left
- [ ] All Phase 2 tests pass, along with `pnpm build` and `pnpm test`

---

## Phase 4: Code improvement

**Sub-agent:** `code-improver`

### What to build

Review the Phase 3 changes (`src/lib/nls/schemas.ts`, `nls-tools.ts`, `wiki.ts`, `club-clone.ts`) for readability, consistency with the existing schemas (`ClubSchema`, `PyramidLeagueClubSchema`), and any further duplication that could share a schema (e.g. `ClubSchema` vs the club detail schema). Apply Medium and High suggestions.

### Acceptance criteria

- [ ] code-improver has reviewed all Phase 3 files
- [ ] All Medium and High suggestions are applied or explicitly declined with a reason
- [ ] `pnpm build` and `pnpm test` pass

---

## Phase 5: Code review gate

**Sub-agent:** `code-reviewer`

### What to build

Correctness review of Phases 3–4. In particular:
- check that no schema strips fields from tool output;
- check that required fields really are always present in the Phase 1 fixtures;
- check that moving the schemas didn't change `wiki.ts` or `club-clone.ts` behaviour.

### Acceptance criteria

- [ ] code-reviewer has reviewed all changed files
- [ ] All blocking and major issues are resolved
- [ ] `pnpm build` and `pnpm test` pass

---

## Phase 6: Documentation

**Sub-agent:** `docs`

### What to build

- `docs/NLS.yaml`:
  - add response schemas for `ReferenceData`, `ClubFullDetail/{urlFriendlyName}` and `ClubSearch/{term}`;
  - define the missing `ClubFullDetails` component;
  - correct the `WikiPageApiEntity` content field to match Phase 1.

  All of these come from the Phase 1 fixtures.
- `docs/CODEBASE.md`:
  - fill in the "Response validation" column for the five tools;
  - document `src/lib/nls/schemas.ts` and the passthrough rule under Shared library;
  - add the new tests to the Testing table;
  - remove the "Unvalidated tool responses" known gap.

### Acceptance criteria

- [ ] `docs/NLS.yaml` defines every response schema the five tools now validate against, with no dangling `$ref`
- [ ] `docs/CODEBASE.md` tool table shows a schema for every NLS tool
- [ ] "Unvalidated tool responses" is removed from known gaps
