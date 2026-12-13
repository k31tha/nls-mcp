# nls-mcp Codebase Reference

How the code in this repository fits together: each layer, its public surface, the NLS API endpoints it calls, and the CLI scripts built on top of it. For the upstream REST contract see [`NLS.yaml`](NLS.yaml); for commands and conventions see the root [`CLAUDE.md`](../CLAUDE.md).

## Contents

- [Architecture](#architecture)
- [Runtime topologies](#runtime-topologies)
- [Host — `src/host/app.ts`](#host)
- [Agent — `src/agent/agent.ts`](#agent)
- [Gateway — `src/client/gateway.ts`](#gateway)
- [MCP servers — `src/server/`](#mcp-servers)
- [MCP tools reference](#mcp-tools-reference)
- [Web API — `src/api/server.ts`](#web-api)
- [Web frontend — `web/`](#web-frontend)
- [Shared library — `src/lib/`](#shared-library)
- [CLI scripts — `src/scripts/`](#cli-scripts)
- [Configuration](#configuration)
- [Testing](#testing)
- [Troubleshooting](#troubleshooting)
- [Known gaps and inconsistencies](#known-gaps-and-inconsistencies)

---

## Architecture

```
┌──────────────────────┐        ┌──────────────────────┐
│ Host (src/host)      │        │ Web API (src/api)    │  ◄── React UI (web/) via Vite proxy
│  CLI demo            │        │  /api/chat, /api/tools│
└─────────┬────────────┘        └─────────┬────────────┘
          │ owns                          │ owns
          ▼                               ▼
     ┌─────────────────────────────────────────┐
     │ Agent (src/agent)  — Claude tool-use loop│
     └────────────────────┬────────────────────┘
                          │ listTools / callTool
                          ▼
     ┌─────────────────────────────────────────┐
     │ MultiServerGateway (src/client)         │
     │   one MCP SDK Client per server          │
     └────────────────────┬────────────────────┘
               stdio      │      Streamable HTTP
                          ▼
     ┌─────────────────────────────────────────┐
     │ MCP server "nls" (src/server)           │
     │   tools/nls-tools.ts                    │
     │   tools/league-scraper-tools.ts         │
     └────────────────────┬────────────────────┘
                          │ src/lib (fetchJson, apiCall, Wikipedia, cheerio)
                          ▼
          NLS REST API · Wikipedia · league websites (Playwright)
```

The Agent never talks to a server directly — it only sees the Gateway's `listTools()` / `callTool()` interface. The CLI scripts bypass the MCP layers entirely and call `src/lib` directly.

## Runtime topologies

| Mode | Start | Path |
|------|-------|------|
| CLI demo, stdio | `pnpm dev:host` | Host spawns `src/server/nls.ts` as a child process via `pnpm exec tsx` (or `node build/server/nls.js` when built) |
| CLI demo, HTTP | `pnpm dev:server:http` then `pnpm dev:host -- --http` (or `MCP_TRANSPORT=http`) | Host connects to `${MCP_HTTP_BASE_URL}/mcp/nls`, sending the `MCP_HTTP_TOKEN` bearer token |
| Web chat | `pnpm dev:server:http`, `pnpm dev:api`, `pnpm dev:web` | Browser → Vite (5173) → `/api` proxy → API (3001) → MCP HTTP (3000) |
| External MCP client | `pnpm dev:server:http` | `.mcp.json` registers `http://localhost:3000/mcp/nls` for Claude Code, with `Authorization: Bearer ${MCP_HTTP_TOKEN}`. Claude Code expands the variable from its own environment, not from `.env` |

Every HTTP mode needs `MCP_HTTP_TOKEN`: the server won't start without it, and clients must send it (see [Authentication](#mcp-http-auth)).

### Connectivity and credentials

What each connection carries. Dashed lines are the alternative stdio path; nothing on it is authenticated, because it is a child process of the Host.

```mermaid
flowchart LR
  browser["Browser<br/>React UI (web/)"]
  vite["Vite dev server<br/>:5173"]
  api["Web API<br/>src/api/server.ts :3001"]
  host["Host<br/>src/host/app.ts"]
  cc["Claude Code<br/>(.mcp.json)"]
  http["MCP server, HTTP<br/>src/server/http.ts :3000<br/>/mcp/nls"]
  stdio["MCP server, stdio<br/>src/server/nls.ts"]
  anthropic["Anthropic API"]
  nls["NLS REST API"]
  wiki["Wikipedia"]
  leagues["League websites"]

  browser -- "sessionId (UUID, not a secret)<br/>no auth" --> vite
  vite -- "proxy /api" --> api
  api -- "Authorization: Bearer MCP_HTTP_TOKEN" --> http
  host -- "--http: Authorization: Bearer MCP_HTTP_TOKEN" --> http
  cc -- "Authorization: Bearer MCP_HTTP_TOKEN<br/>(from Claude Code's environment)" --> http
  host -. "stdio: no token<br/>env: NLS_API_BASE_URL, WIKIPEDIA_*, DEBUG" .-> stdio
  api -- "x-api-key: ANTHROPIC_API_KEY<br/>(LLM mode)" --> anthropic
  host -- "x-api-key: ANTHROPIC_API_KEY<br/>(LLM mode)" --> anthropic
  http -- "no credentials" --> nls
  stdio -. "no credentials" .-> nls
  http -- "no credentials<br/>(browser User-Agent)" --> wiki
  http -- "Playwright, no credentials" --> leagues
```

| Connection | Credential or identifier | Where it is set | Checked by |
|------------|--------------------------|-----------------|------------|
| Browser → Web API (via the Vite proxy) | `sessionId` UUID in the JSON body; no auth | `crypto.randomUUID()` per tab in `App.tsx` | `/api/chat` validates it is a UUID; it selects the conversation, it doesn't authenticate |
| Web API → `/mcp/nls` | `Authorization: Bearer <MCP_HTTP_TOKEN>` | `mcpHttpAuthHeaders()`, from `.env` | `bearerAuth` in `http.ts` (`401` on mismatch) |
| Host (`--http`) → `/mcp/nls` | Same bearer token | Same | Same |
| Claude Code → `/mcp/nls` | Same bearer token | `.mcp.json` header, `${MCP_HTTP_TOKEN}` from Claude Code's environment (not `.env`) | Same |
| Host (stdio) → `nls.ts` | None: a child process over stdin/stdout | `stdioServerEnv()` forwards config only; secrets stay in the Host | — |
| Agent (in the Web API or Host) → Anthropic API | `x-api-key: <ANTHROPIC_API_KEY>` | The Anthropic SDK reads `ANTHROPIC_API_KEY`; unset means keyword fallback and no call | Anthropic |
| MCP server or CLI scripts → NLS REST API | None. `fetchJson` sends only `Accept` and `Content-Type`, including on the write endpoints (`AddClub`, `EditClub`, `AddClubSocial`) | — | — (see known gaps and [`NLS-API-AUTH.md`](NLS-API-AUTH.md)) |
| MCP server → Wikipedia | None; article HTML fetches send a browser `User-Agent` and summary fetches send `nls-mcp` | `wikipedia.ts` | — |
| MCP server → league websites | None (headless Chromium) | `league-scraper-tools.ts` | — |

`MCP_HTTP_TOKEN` is the only secret that crosses a process boundary inside the system. `ANTHROPIC_API_KEY` goes only from the process running the Agent to Anthropic.

---

<a id="host"></a>
## Host — `src/host/app.ts`

Scripted demo entry point. It:

1. Creates a `MultiServerGateway` and registers one server named `nls` — over stdio by default, or HTTP when `--http` is passed or `MCP_TRANSPORT=http`. Over stdio it passes `env: stdioServerEnv()`; over HTTP it sends `mcpHttpAuthHeaders()`.
2. Creates an `Agent`, calls `initialize()` to load tools, and prints the tool list and mode (LLM vs keyword fallback).
3. Sends two hard-coded messages (`"What can you do?"`, `"List all active clubs in Non League Social"`) and prints the thinking line, each tool call and the answer.
4. Calls `gateway.close()`.

`serverPath(name, isTs?)` (exported) returns `pnpm exec tsx src/server/<name>.ts` when running from source, otherwise `node build/server/<name>.js`. `isTs` defaults to `import.meta.url.endsWith(".ts")`. The SDK starts the command with `cross-spawn`, which resolves pnpm's `.cmd` shim on Windows.

`stdioServerEnv(source = process.env)` (exported) returns the NLS server's config variables that are set in `source`: `NLS_API_BASE_URL`, `WIKIPEDIA_API_URL`, `WIKIPEDIA_WIKI_URL` and `DEBUG`. The SDK starts a stdio server with only `getDefaultEnvironment()`, an OS allow-list (`PATH`, `APPDATA`, `USERPROFILE`, …), so without this the child would never see them. The Host has already loaded `.env`, so values come from `.env` or the shell (shell wins). Only these four are forwarded: secrets such as `ANTHROPIC_API_KEY` and `MCP_HTTP_TOKEN` stay in the Host. A new variable read by the NLS server must be added to `NLS_SERVER_ENV_VARS` in `app.ts`.

<a id="agent"></a>
## Agent — `src/agent/agent.ts`

```ts
class Agent {
  constructor(gateway: MultiServerGateway)
  initialize(): Promise<void>            // caches gateway.listTools()
  get availableTools(): ToolInfo[]
  get usesLLM(): boolean                 // true when ANTHROPIC_API_KEY is set
  clearHistory(): void
  processMessage(msg: string): Promise<AgentResponse>
}

interface AgentResponse {
  thinking: string;                                              // short summary, e.g. "Used 2 tool(s) to answer."
  toolCalls: { tool: string; args: Record<string, unknown>; result: string }[];
  answer: string;
}
```

**LLM mode** (`ANTHROPIC_API_KEY` present):

- MCP tool schemas are mapped 1:1 to Anthropic tools (`name`, `description`, `input_schema` = the MCP `inputSchema`).
- The user message is appended to `conversationHistory`, which persists across calls until `clearHistory()`. History belongs to the `Agent` instance, so the web chat is multi-turn per session: the Web API keeps one `Agent` per `sessionId` (see [Web API](#web-api)), and resets a session by dropping its `Agent` rather than calling `clearHistory()`.
- Calls `messages.create` (model `claude-sonnet-5-5`, `max_tokens: 1024`) and loops while `stop_reason === "tool_use"`: each `tool_use` block is executed through `gateway.callTool`, errors are caught and returned to the model as `"Error: …"` text, and the `tool_result` blocks are sent back as a user turn.
- The final text blocks are joined into `answer`.

**Keyword fallback** (no key): matches the lower-cased message against three rules and makes at most one tool call. The first rule that matches wins:

| Message contains | Tool call |
|------------------|-----------|
| `search` and a `"double-quoted term"` | `club_search({ term })` |
| `step <n>` | `search_pyramids({ pyramidStep: n })` |
| the word `club`/`clubs` and `list` or `all` | `club_list({ filter })` — `"active"` when the whole word `active` appears (`inactive` does not count), else `"all"` |

A rule fires only if the gateway's tool list contains that tool, so a missing tool falls through rather than throwing `Unknown tool`. If nothing matches, the answer is `I have these tools: <names>.` with no tool calls. On a match, `answer` is the raw tool result text and `thinking` is `Keyword match → <tool>(<args JSON>)`. The fallback doesn't use or add to `conversationHistory`.

<a id="gateway"></a>
## Gateway — `src/client/gateway.ts`

MCP requires one `Client` per server, so the gateway is split in two.

**`McpGateway`** — one SDK `Client` (`name: "mcp-gateway"`) and one transport.

| Method | Behaviour |
|--------|-----------|
| `connect(command, args, env?)` | `StdioClientTransport` — spawns the server process with the SDK's OS allow-list plus `env` |
| `connectHttp(url, headers?)` | `StreamableHTTPClientTransport`; `headers` are sent with every request (`requestInit.headers`) |
| `listTools()` | Returns `ToolInfo { name, description?, inputSchema }[]` |
| `callTool(name, args)` | Validates the raw result with the SDK's `CallToolResultSchema` (throws `ZodError` on mismatch), then joins all `text` content items with `\n`. Non-text content is dropped. |
| `close()` | Closes the client |

**`MultiServerGateway`** — presents many servers as one tool surface.

| Method | Behaviour |
|--------|-----------|
| `addServer({ name, command, args, env? })` | Connects over stdio (passing `env` to the process), lists tools and records `toolName → serverName` in `toolRoutes` |
| `addHttpServer({ name, url, headers? })` | Same, over Streamable HTTP, sending `headers` with every request |
| `listTools()` | Concatenates every server's tools (fetched live, not from the route map) |
| `callTool(name, args)` | Routes by `toolRoutes`; throws `Unknown tool "<name>". Known tools: …` if unrouted |
| `close()` | Closes every gateway in parallel and clears both maps |

If two servers expose the same tool name, the server added last wins the route.

`mcpHttpAuthHeaders(token = process.env.MCP_HTTP_TOKEN)` (exported) returns `{ Authorization: "Bearer <token>" }`, or `undefined` when the token is unset or empty. The Host and the Web API pass it as `headers` to `addHttpServer`.

<a id="mcp-servers"></a>
## MCP servers — `src/server/`

Both entry points create an `McpServer({ name: "nls", version: "1.0.0" })` with `registerNlsTools` and `registerLeagueScraperTools`, so stdio and HTTP clients see the same 14 tools.

| File | Transport |
|------|-----------|
| `nls.ts` | stdio; loads `.env` (`dotenv/config`) for standalone runs |
| `http.ts` | Streamable HTTP on `MCP_HTTP_HOST:PORT` (default `127.0.0.1:3000`) |

In `http.ts` the server is built by the exported `createNlsServer()`, which `http.test.ts` uses to check the registered tools.

<a id="mcp-http-auth"></a>
**Authentication.** Every `/mcp/nls` request must send `Authorization: Bearer <MCP_HTTP_TOKEN>`.
- `http.ts` exits with code 1 at startup if `MCP_HTTP_TOKEN` is unset or empty, logging `MCP_HTTP_TOKEN is required: …`. There is no unauthenticated mode.
- The exported `bearerAuth(token)` middleware guards `POST`, `GET` and `DELETE`. It compares the whole header against `Bearer <token>` with `timingSafeEqual` (after a length check). On a mismatch it returns `401` with `WWW-Authenticate: Bearer` and JSON-RPC `-32001 "Unauthorized"`, before any MCP handling.
- With `DEBUG=1` or `DEBUG=true` (read per request), `bearerAuth` writes one line per request to stderr. The token value is never logged; a mismatch reports only the length of the token received, which shows up a truncated or empty value.

  ```
  [bearerAuth] POST /mcp/nls: accepted
  [bearerAuth] POST /mcp/nls: rejected — no Authorization header
  [bearerAuth] POST /mcp/nls: rejected — not a Bearer token
  [bearerAuth] POST /mcp/nls: rejected — token mismatch (4 chars)
  ```

**Binding.** `scrape_league_clubs` loads any URL in a headless browser, so `http.ts` also listens on loopback only by default. One `HOST` value (`MCP_HTTP_HOST`, default `127.0.0.1`) is passed both to `createMcpExpressApp({ host })` and to `app.listen(PORT, HOST)`. Both need it:
- the app adds the SDK's Host-header check against DNS rebinding only when the host is a loopback name;
- the listener's host decides which network interfaces accept connections.

The Host-header check alone doesn't stop another machine, because it can send `Host: localhost`. Setting `MCP_HTTP_HOST=0.0.0.0` (e.g. in a container) exposes the endpoint to the network, where the bearer token is then the only protection; the token travels in clear text unless TLS is added in front. The SDK then logs a warning that DNS rebinding protection is off. `localhost` clients still connect: Node falls back from `::1` to `127.0.0.1`.

`http.ts` mounts `/mcp/nls`, each method behind `bearerAuth`:

- `POST` — stateless: a fresh `McpServer` and `StreamableHTTPServerTransport({ sessionIdGenerator: undefined })` are created per request and closed when the response closes. Unhandled errors return JSON-RPC `-32603`.
- `GET` / `DELETE` — `405` with JSON-RPC `-32000 "Method not allowed."`.

Adding a tool: see [`src/server/CLAUDE.md`](../src/server/CLAUDE.md) for a worked `registerTool` + `apiCall` example. Tools are registered with `server.registerTool(name, { description, inputSchema }, handler)`, where `inputSchema` is a Zod raw shape (an object of Zod fields, not `z.object(...)`). `CLAUDE.md` and the code-reviewer agent describe the same pattern.

## MCP tools reference

All handlers return `{ content: [{ type: "text", text }] }`; failures set `isError: true` and a text starting `Error:` or `Failed:`. Base URLs come from `NLS_API` (see [Configuration](#configuration)).

### `tools/nls-tools.ts` — `registerNlsTools(server)`

| Tool | Input | Upstream call | Response validation |
|------|-------|---------------|---------------------|
| `club_list` | `filter: "active" \| "all"` (default `"all"`) | `GET v2/ClubApi/ClubList` | `ClubSchema[]`; `"active"` keeps `Active === true` |
| `get_pyramid` | — | `GET v1/PyramidApi/GetPyramid` | `PyramidLeagueClubSchema[]` |
| `get_wiki_page` | `name: string` | `GET v3/WikiPageApi/WikiPages/{name}` | `WikiPageSchema` |
| `get_reference_data` | — | `GET v2/ReferenceDataApi/ReferenceData/` | `ReferenceDataSchema` (any JSON object or array, or `null` for 204). The live endpoint answers `204 No Content`, which the tool returns as a non-error `{ referenceData: null, note: "The NLS API returned 204 No Content: no reference data is available." }` |
| `club_search` | `term: string` | `GET v1/ClubApi/ClubSearch/{term}` | `ClubSearchResultsSchema` (groups `{ Initial, ClubCount, Clubs[] }`) |
| `club_detail` | `urlFriendlyName: string` | `GET v2/ClubApi/ClubFullDetail/{urlFriendlyName}` | `ClubFullDetailSchema` |
| `club_detail_by_guid` | `guid: string` | `GET v2/ClubApi/ClubFullDetailByGuid/{guid}` | `ClubFullDetailSchema` |
| `search_pyramids` | optional `pyramidId`, `leagueName`, `leagueUrl`, `pyramidStep`, `wikipedia` | `GET v3/PyramidApi/Pyramids?…` (only supplied filters are sent) | `PyramidLeagueClubSchema[]` |
| `clone_club` | `sourceClubGuid`, `newClubName`, optional `wikiUrl`, `pyramidId` | via [`cloneClub`](#club-clonets) | — |
| `set_club_inactive` | `guid` | via [`setClubInactive`](#club-statusts) | — |
| `get_wikipedia_summary` | `page: string` (article title, or an article URL such as a club's `ClubWikiLink`) | Wikipedia REST `page/summary/{title}` via [`fetchWikipediaSummary`](#nlswikipediats) | Returns `{ title, extract, url }`; a missing article is an `isError` result. Use it for club history: NLS has no wiki page for most clubs, and `get_wiki_page` 404s |
| `get_pyramid_wikipedia_section` | optional `pyramidId`, `leagueName` | `v3/PyramidApi/Pyramids`, takes the **first** match, fetches its `wikipedia` article and runs `extractWikipediaSection(html, wikiPageSection)` | Returns `{ league, wikipedia, wikiPageSection, clubs, paragraphs, tableRows }` |

Path parameters in this table (`{name}`, `{term}`, `{urlFriendlyName}`, `{guid}`) go through `encodeURIComponent`, so input such as `fc halifax/town?x=1` is sent as one path segment rather than splitting into extra segments, a query string or a fragment. The `src/lib/nls` functions behind `clone_club` and `set_club_inactive` (`cloneClub`, `setClubInactive`, `updateClubPyramid`) encode the club GUID in their `ClubFullDetailByGuid/{guid}` requests the same way, as do the CLI scripts through [`clubDetailByGuidUrl`](#nlsconfigts).

`PyramidLeagueClubSchema` fields: `pyramidId`, `leagueName`, `leagueUrl`, `pyramidStep`, `pyramidStepInactive`, `wikipedia`, `wikiPageSection`, `websiteClubsPage` (nullable — returned by the live API but absent from `NLS.yaml`), `clubs: ClubSchema[]`.

`ClubSchema` mirrors the v2 `ClubEntity`: `ClubID`, `ClubName`, `ClubAddress`, `ContactEmailAddr`, `MainWebsite`, `LongLat`, `Source`, `ClubPostcode`, `UrlFriendlyName`, `PyramidId` (string), `Nicknames`, `Active`, `ClubGuid`, `MinorClub`, `DisableAutoUpdate`, `StatusTypeId`.

### `tools/league-scraper-tools.ts` — `registerLeagueScraperTools(server)`

Both tools launch headless Chromium through Playwright, wait for `networkidle`, and always close the browser. Chromium runs inside the MCP server process, so whichever machine runs `nls.ts` or `http.ts` needs `pnpm playwright install chromium`. Without it the tools are still listed, but every call returns `isError: true`.

| Tool | Input | Returns |
|------|-------|---------|
| `scrape_league_clubs` | `url` (URL), `selector` (CSS), `attribute` (default `"textContent"`) | `{ name, url }[]` — `name` is the text or named attribute; `url` is the element's `href` if it is an `<a>`, else its first descendant `<a>`, else `null` |
| `get_national_league_clubs` | `url` (e.g. `https://www.thenationalleague.org.uk/clubs/national`) | `{ url, clubs }` — clubs from `a.nlcd__card` elements with absolute `href`; the name is the card image's `alt` without its trailing " crest" (`nationalLeagueClub`). The site's earlier `.content-card` markup no longer exists |

The exported helpers `scrapeClubs(pageUrl, selector, attribute)` and `scrapeNationalLeague(url)` are reused by `src/scripts/league-scraper.ts`. More detail: [`src/server/tools/LEAGUE-SCRAPER.md`](../src/server/tools/LEAGUE-SCRAPER.md).

---

<a id="web-api"></a>
## Web API — `src/api/server.ts`

Express app with `cors()` and `express.json()`. On startup it connects a `MultiServerGateway` to `${MCP_HTTP_BASE_URL ?? "http://localhost:3000"}/mcp/nls` sending `mcpHttpAuthHeaders()`, and initialises a startup `Agent`, which serves `/api/tools`; if that fails it logs and exits with code 1 (so the MCP HTTP server must already be running).

| Route | Body | Response |
|-------|------|----------|
| `GET /api/tools` | — | `ToolInfo[]` |
| `POST /api/chat` | `{ sessionId: string (UUID), message: string }` (message min length 1, Zod-validated) | `AgentResponse`; `400 { error }` on invalid body, including a missing or non-UUID `sessionId`; `500 { error: "Failed to process message" }` on agent failure |
| `POST /api/chat/reset` | `{ sessionId: string (UUID) }` | `{ ok: true }` after dropping that session's `Agent`; `400 { error }` on invalid body |

Listens on `API_PORT` (default 3001).

**Sessions.** Each `sessionId` gets its own `Agent`, and so its own conversation history, created and initialised on the first `/api/chat` for that ID. All sessions share the one `MultiServerGateway`. The map holds at most 100 sessions (`MAX_SESSIONS`); when it is full, the least recently used session is dropped and that client's next message starts a new conversation. Sessions live in memory only, so a restart clears them all.

<a id="web-frontend"></a>
## Web frontend — `web/`

A pnpm workspace package, `mcp-chat-web` (React 19, Vite 7, Tailwind 4). `pnpm-workspace.yaml` lists it under `packages`, so `pnpm install` at the repo root installs its dependencies too, and the root `allowBuilds: esbuild` permission applies to it. `pnpm dev:web` runs `pnpm --filter mcp-chat-web dev`.

`web/package.json` must list `vite` itself, not just the Vite plugins. The root has a `vite` command (it comes with `vitest`), but `web/vite.config.ts` can't import packages from the root, so without its own `vite` the dev server fails with `Cannot find package 'vite'`. `vite` is pinned to `^7`, the newest major version `@vitejs/plugin-react` 4.x supports.

`vite.config.ts` proxies `/api` to `http://localhost:3001`. `App.tsx` generates a `sessionId` per tab with `crypto.randomUUID()`, keeps a `ChatMessage[]` list, posts each input with the `sessionId` to `/api/chat`, sends the same `sessionId` to `/api/chat/reset` on "New Chat", and renders the assistant's `answer` together with its `thinking` and `toolCalls`.

---

<a id="shared-library"></a>
## Shared library — `src/lib/`

### `generic/fetch-json.ts`

```ts
class HttpError extends Error { readonly status: number }

fetchJson<T>(url, options?: { method?: string; body?: unknown }, schema?: z.ZodType<T>): Promise<T>
```

- Sends `Accept: application/json`; when `body` is given, JSON-encodes it and adds `Content-Type`.
- On a non-2xx status throws `HttpError` whose message includes status, method, URL and the first 300 characters of the response body.
- A `204 No Content` response is returned as `null` without reading the (empty) body. The `null` still goes through the schema, so a schema that doesn't allow it throws `ZodError` rather than a JSON `SyntaxError`.
- Parses with `schema.parse` when a schema is given (throws `ZodError`); otherwise casts.
- Logs requests and responses to stderr when `DEBUG=1` or `DEBUG=true`.

### `generic/api-call.ts`

```ts
apiCall<T>(url, options?, schema?, transform?: (data: T) => unknown): Promise<ApiCallResult>
```

Wraps `fetchJson` into an MCP tool result. Success: the JSON-stringified (optionally transformed) data. Errors never throw — they become `isError: true` results:

| Cause | Text |
|-------|------|
| `ZodError` | `Error: API response failed validation — …` |
| `HttpError` | `Error: API returned <status> …` |
| anything else | `Error: fetch failed — …` |

### `generic/html-extract.ts`

cheerio-based Wikipedia HTML parsing. Relative links are resolved to `https://en.wikipedia.org` (handles absolute, `//`, `./` and `/` forms).

| Export | Purpose |
|--------|---------|
| `extractTextBySelector(html, selector)` | Trimmed, non-empty text of every match |
| `extractWikipediaSection(html, sectionId)` | Returns `{ clubs: { name, url }[], paragraphs, tableRows }` — see below |
| `extractClubWebsiteFromWikiPage(html)` | Infobox "Website" row, else the first "official website" link under `External_links`; `null` if neither |
| `extractClubLeagueFromWikiPage(html)` | Infobox "League" row link as `{ name, url }`, or `null` |

`extractWikipediaSection` has two modes, chosen by whether `sectionId` looks like a CSS selector (contains whitespace, `>`, `.`, `[` or `:`):

- **CSS selector** — every match becomes a club. A trailing `> a` is stripped so the parent cell is selected instead, which keeps clubs that have no link (`url: ""`). Invalid selectors return empty results.
- **Section ID** — spaces become underscores and the element with that `id` is located. Scope is the enclosing `<section>` (Parsoid HTML) or, for regular article HTML, the siblings after the heading (or its `div.mw-heading` wrapper) up to the next heading of the same or higher level. Paragraphs are collected from the scope. Club rows come from:
  1. the table right after `<span id="sports-table-{sectionId}">` (the `{{Sports table}}` module) if one exists, otherwise
  2. every table in scope **except** infoboxes, `role="presentation"` layout tables and `plainrowheaders` head-to-head results grids.

  In each row the club is the first cell containing a link, so it works whether or not the table has a position column.

### `nls/config.ts`

```ts
NLS_API = { v1: `${root}/api`, v2: `${root}/api/v2`, v3: `${root}/api/v3` }
// root = NLS_API_BASE_URL ?? "https://nonleaguesocial.co.uk"

clubDetailByGuidUrl(guid: string): string
// `${NLS_API.v2}/ClubApi/ClubFullDetailByGuid/${encodeURIComponent(guid)}`
```

`clubDetailByGuidUrl` is used by `pyramid-wikipedia-clubs.ts` and `wikipedia-club-check.ts`. The `src/lib/nls` club functions (`setClubInactive`, `updateClubPyramid`, `cloneClub`) still build the same encoded URL inline.

<a id="nlsschemasts"></a>
### `nls/schemas.ts` — NLS response schemas

Shared response schemas for the read-only NLS tools, built from real responses captured as fixtures in `src/server/tools/__fixtures__/`. Each requires only the fields that identify the record and is `.passthrough()` at every level, so unknown fields are never stripped.

| Schema | Endpoint | Required fields |
|--------|----------|-----------------|
| `WikiPageSchema` | `v3/WikiPageApi/WikiPages/{name}` (also used by `wiki.ts`) | `WikiPageID`, `WikiPageName`, `WikiContent`, `CreatedDate` / `ModifiedDate` (nullable) |
| `ReferenceDataSchema` | `v2/ReferenceDataApi/ReferenceData/` | none: any JSON object or array, or `null` (204 No Content, which is what the live endpoint returns, so no payload exists to model) |
| `ClubSearchResultsSchema` | `v1/ClubApi/ClubSearch/{term}` (also used by [`club-search.ts`](#nlsclub-searchts)) | per group `Initial`, `ClubCount`, `Clubs[]`; per club `ClubID`, `ClubName`, `ClubGuid` (nullable) |
| `ClubFullDetailSchema` | `v2/ClubApi/ClubFullDetail/{urlFriendlyName}` and `ClubFullDetailByGuid/{guid}` (same shape) | `ClubID`, `ClubName`, `ClubGuid`, `UrlFriendlyName` (nullable) |

`validateOnly(schema)` checks a response against a schema but returns the response as received. The tools use it because a parsed passthrough object puts the schema's keys first, which would reorder the JSON sent to the model. With it, tool output is the API JSON unchanged.

### `nls/wikipedia.ts`

Re-exports the `html-extract` helpers and adds fetchers. Each throws `Error("Wikipedia: <status> <text> for …")` on non-2xx.

| Function | Source |
|----------|--------|
| `fetchWikipediaPage(name)` | REST `page/summary` → `extract` text |
| `fetchWikipediaSummary(input)` | REST `page/summary` → `{ title, extract, url }`. `input` is a title or a `wikipedia.org/wiki/…` URL; `wikipediaTitleFromInput` takes only the title from a URL, so the request always goes to `WIKIPEDIA_API_URL`. Sends `User-Agent: nls-mcp` |
| `fetchWikipediaHtml(name)` | REST `page/html` (Parsoid HTML) |
| `fetchWikipediaPageHtml(name)` | `${WIKIPEDIA_WIKI_URL}/{name}` — the rendered article, sent with a browser `User-Agent` |
| `fetchWikipediaPageHtmlByUrl(url)` | Same, for a full URL |

### `wikiPageSection` — what NLS stores and which page it is for

Each `PyramidApi/Pyramids` record has a `wikipedia` article title and a `wikiPageSection` string that says where that article lists the league's clubs. `extractWikipediaSection` reads the string in one of two ways (see [`generic/html-extract.ts`](#generichtml-extractts)). Checked on 2026-12-12 against all 51 records:

| Kind | Count | Example | What it matches today |
|------|-------|---------|-----------------------|
| CSS selector | 43 (step 1: 1, step 2: 2, step 3: 4, step 4: 8, step 5: 13, step 6: 15) | `#mw-content-text > div.mw-content-ltr.mw-parser-output > table:nth-child(39) > tbody > tr:nth-child(n+2) > td:nth-child(1) > a` | Nothing, on the league's main article or on its 2026–27 season article |
| Section id | 6 | `Stadia_and_locations` | Not on any main article. On the season article for 4 of the 6; 1 is missing there and 1 has no season link |
| Empty | 2 | — | — |

**Which page each kind is for**

- **Selectors target the main article** (`wikipedia`, e.g. `National_League_(division)`). They address the article body by position (`div.mw-parser-output > table:nth-child(N)`). That layout no longer exists: the page now wraps its content in `<section>` elements, so `div.mw-parser-output` has about a dozen children and none is a club table. The selectors were presumably captured before that change; the repo can't prove it.
- **Section ids target season articles** (e.g. `2026–27_National_League`). A league's main article has no stadium section, and a season article does. The ids are the same kind of value that `pyramid-wikipedia` writes into the `Section` column of `pyramid-wikipedia.csv`.

**Which code reads which page**

| Code | Page | Uses the stored `wikiPageSection` |
|------|------|------------------------------------|
| `get_pyramid_wikipedia_section` tool | Main article | Always, as given. It returns `{ clubs: [], paragraphs: [], tableRows: [] }` as a success when a selector matches nothing |
| `wikipedia-section`, `wikipedia-check`, `wikipedia-club-check` | Main article (`league.wikipedia`) | Always. `wikipedia-check` flags a league as stale when it yields 0 clubs. `wikipedia-fix` tries other `nth-child` numbers, which can't help when the structure itself changed |
| `pyramid-wikipedia` | Season article | Last resort only, after heading discovery (stadia, then division name). It only needs the field to be non-empty |
| `pyramid-wikipedia-clubs` | Season article | Never. It reads the discovered id from the CSV `Section` column |

So the season-based scripts work without the stored selectors (24 clubs each for the three National League competitions in the Dec 2 CSV), while everything that reads the main article with the stored value is empty for the 43 selector leagues.

### `nls/wiki.ts` — NLS wiki pages

Endpoint `v3/WikiPageApi/WikiPages`. Responses are validated with `WikiPageSchema` from [`schemas.ts`](#nlsschemasts): `WikiPage { WikiPageID, WikiPageName, WikiContent, CreatedDate, ModifiedDate }` (passthrough).

| Function | Behaviour |
|----------|-----------|
| `getWikiPage(name)` | `GET …/{name}`; returns `null` on 404 |
| `createWikiPage(name, content)` | `POST …` with `{ WikiPageName, WikiContentBase64 }` |
| `updateWikiPage(name, content)` | `POST …/{name}` with the same body |
| `getOrCreateWikiPage(name, wikipediaName, { refresh? })` | Returns the existing page unless `refresh`; otherwise fetches Parsoid HTML for `wikipediaName` and creates or updates |

<a id="nlsclub-searchts"></a>
### `nls/club-search.ts`

`findClubByName(name): Promise<ClubSearchClub | undefined>` searches `v1/ClubApi/ClubSearch/{name}` (name URI-encoded), validates with `ClubSearchResultsSchema`, flattens the groups and returns the club whose `ClubName` equals `name` ignoring case. `ClubSearchClub` is `{ ClubID, ClubName, ClubGuid: string | null }` plus passthrough fields.

The endpoint groups clubs by initial (`[{ Initial, ClubCount, Clubs }]`), so callers must not parse it as a flat club array. `cloneClub` and `pyramid-wikipedia-clubs --add-wiki-only` use this function for their "already exists" check.

<a id="club-statusts"></a>
### `nls/club-status.ts`

`setClubInactive(guid): Promise<{ success: true; clubName } | { success: false; errors }>` — reads `v2/ClubApi/ClubFullDetailByGuid/{guid}`, re-posts it to `v2/ClubApi/EditClub` with `Active: false` (and `ClubAddress: "tbc"` when blank, because EditClub requires an address). `fluentErrors` in the response become `errors`.

### `nls/club-pyramid.ts`

`updateClubPyramid(clubGuid, pyramidId): Promise<EditClubResponse>` moves a club to another league.

- `POST /api/ClubApi/UpdateClubPyramid` fails on the server side (Entity Framework change-tracker error), so this function reads the club, parses it with `ClubEntitySchema` (which strips non-entity fields such as `Socials`), and writes it back through `v2/ClubApi/EditClub` with only `PyramidId` changed (sent as a string). A blank address becomes `"tbc"`.
- If EditClub returns `fluentErrors` it throws — the message notes the update **may still have been applied**, because that has been seen in practice.
- EditClub does **not** enforce `DisableAutoUpdate`; callers must check it.

<a id="club-clonets"></a>
### `nls/club-clone.ts`

`cloneClub(sourceGuid, newName, wikiUrl?, pyramidId?): Promise<CloneResult>`

1. Reads the source club (`ClubFullDetailByGuid`).
2. Looks up `newName` with [`findClubByName`](#nlsclub-searchts). A case-insensitive exact name match is reused (`alreadyExisted: true`); otherwise `v2/ClubApi/AddClub` creates a club with the source's address, postcode, website, location, email, nicknames and `MinorClub`, plus `Active: true`, `DisableAutoUpdate: true`, `StatusTypeId: 1`. `ClubID` 0 or `fluentErrors` → `{ success: false }`.
3. Wiki link = `wikiUrl ?? source.ClubWikiLink`. If the target already has the same link nothing happens; if it has a different one a mismatch is logged and it is left as is; if it has none, `v2/ClubApi/AddClubSocial` is called with `SocialMedia_SocialMediaID: 10` (Wikipedia).
4. When `pyramidId` is given, calls `updateClubPyramid`.

---

<a id="cli-scripts"></a>
## CLI scripts — `src/scripts/`

Each script loads `.env`, accepts `--debug` (sets `DEBUG=1` for `fetchJson` logging), and runs with `pnpm <name>` or `tsx src/scripts/<name>.ts`. Scripts that call `bail()` print usage on bad arguments.

| Script | Purpose | Writes to NLS? |
|--------|---------|----------------|
| `wiki` | Get, create, update or get-or-create an NLS wiki page | yes (create/update) |
| `pyramid` | Query `v3/PyramidApi/Pyramids` with filters and print the JSON | no |
| `league-scraper` | Run the Playwright scrapers from the CLI | no |
| `wikipedia-section` | Print `extractWikipediaSection` output for one league | no |
| `wikipedia-check` | Check every active league's configured section still yields clubs | no |
| `wikipedia-fix` | Suggest corrected `:nth-child(n)` selectors for broken CSS sections | no (prints only) |
| `pyramid-wikipedia` | Find each league's current-season article and club section → `pyramid-wikipedia.csv` | no |
| `pyramid-wikipedia-clubs` | Match season-article clubs against NLS → `pyramid-wikipedia-clubs.csv` | optional |
| `wikipedia-club-check` | Full outer join of Wikipedia vs NLS for every league → `wiki-pyramid-check.csv` | optional |

### `wiki`

```bash
pnpm wiki -- --name <page> --method get|create|update|getOrCreate \
  [--content <text>] [--wikipedia-name <title>] [--refresh]
```

`create`/`update` require `--content`; `getOrCreate` requires `--wikipedia-name`.

### `pyramid`

```bash
pnpm pyramid -- [--pyramid-id <id>] [--league-name <name>] [--league-url <slug>] \
  [--pyramid-step <n>] [--wikipedia <title>]
```

### `league-scraper`

```bash
pnpm league-scraper -- --method national-league [--competition national|north|south]
pnpm league-scraper -- --method generic --url <url> --selector <css> [--attribute <attr>]
# --dump-html saves the rendered page to league-scraper-dump.html instead of scraping
```

### `wikipedia-section`

```bash
pnpm wikipedia-section -- --pyramid-id <id> | --league-name <name> [--selector <css-or-id>]
```

`--selector` overrides the league's stored `wikiPageSection`.

### `wikipedia-check`

Lists every active league with `wikipedia` and `wikiPageSection` set, showing Wikipedia club count vs active NLS club count. A league is flagged stale when extraction returns 0 clubs or errors. `--onlystale` prints only stale leagues, with their selector.

### `wikipedia-fix`

For each league whose selector returns fewer than 5 results, tries `:nth-child(1..80)` in place of the first `:nth-child(n)` in the selector until it gets at least `max(5, 50% of active NLS clubs)` results, then prints the fixed selector. It does not write the fix back.

### `pyramid-wikipedia`

```bash
pnpm pyramid-wikipedia -- [--season 2025-26]
```

For each active league with a `wikipedia` title, ordered by step then name:

1. **Season link.** Uses the title itself if it already contains the season (hyphen or en dash). Otherwise tries the article `"<season> <title>"`, then `findCurrentSeasonLink` on the league article, then `rewritePreviousSeasonLink` (rewrites a previous-season link to the target season and checks it exists).
2. **Redirect guard.** Resolves redirects and rejects the result if it no longer contains the league's normalised title, then retries once through the previous-season rewrite.
3. **Section.** Season HTML is cached per page (key decoded, en dash folded to hyphen). Candidate sections are tried in order — stadia/grounds sections (`findStadiaSections`), division-name sections (`findLeagueDivisionSections`), then the NLS-configured `wikiPageSection`. The first one that yields clubs wins. Each `(page, section)` pair is claimed once, so leagues sharing a season article (e.g. divisions of one league) do not reuse the same section.

Output columns: `Step,League,CurrentWikipedia,SeasonLink,Clubs,Section,FirstClub`. Sentinel values such as `(no <season> link found)`, `ERROR: …` and `(not found)` mark failures. Exported for tests: `parseArgs`, `resolveHref`, `previousSeasonVariants`, `rewriteSeasonInUrl`, `rewritePreviousSeasonLink`, `findCurrentSeasonLink`, `findLeagueDivisionSections`.

### `pyramid-wikipedia-clubs`

Reads `pyramid-wikipedia.csv` (rows where `SeasonLink` is a URL and `Section` resolved), extracts each league's clubs, and matches them against every NLS club (inactive ones included) using `matchNlsClub`. Steps are tried in order and the first hit wins:

1. Exact normalised wiki URL.
2. URL after stripping `F.C.`/`A.F.C.`-style patterns, on either side.
3. Exact name among clubs already assigned to this league.
4. Name with the FC suffix stripped and special characters folded (`&`, apostrophes, …), across all clubs.

When several clubs match, a club in the same league is preferred, otherwise the lowest step. Status: `MATCHED`, `MATCHED_WRONG_LEAGUE`, `MATCHED_UNASSIGNED` (no league) or `WIKI_ONLY` (no match).

Write modes (interactive `y/n/q` prompts unless `--bulk`):

- `--add-wiki-only` — creates each `WIKI_ONLY` club via `AddClub` + `AddClubSocial`, taking the website from the club's Wikipedia infobox. A club that `findClubByName` already finds in NLS is skipped. If the search itself fails, the club is created anyway.
- `--fix-wrong-league` — `selectWrongLeagueFixes` removes duplicate rows and never includes `DisableAutoUpdate` clubs. In bulk mode it also skips inactive clubs and clubs that are wrong-league under more than one league. The remaining clubs are moved with `updateClubPyramid`.

Exported for tests: `buildNlsIndexes`, `matchNlsClub`, `selectWrongLeagueFixes`, types `NLSClub`, `WrongLeagueCandidate`.

### `wikipedia-club-check`

Older, wider check, driven by each league's configured `wikipedia`/`wikiPageSection` instead of the season CSV. It does a full outer join per league and adds these statuses on top of the four above:

| Status | Meaning |
|--------|---------|
| `URL_MISMATCH` | Name matched a club in this league but the wiki URLs differ |
| `PYRAMID_ONLY` | NLS club assigned to the league but absent from the Wikipedia section |
| `UNASSIGNED` | Active NLS club with no league |
| `NO_WIKI_LEAGUE` | Club assigned to a league with no Wikipedia page configured |

For `PYRAMID_ONLY` / `UNASSIGNED` / `NO_WIKI_LEAGUE` clubs that have a wiki URL, it fetches the club's own article and records the infobox league (`WikiClubLeague`, `WikiClubLeagueStep`, or `NO_LEAGUE_LINK` / `NOT IN PYRAMID` / `FETCH_ERROR`).

Output defaults to `wiki-pyramid-check.csv` (`--output <file>` to change). Write modes (`--bulk` skips prompts):

- `--clone` — `cloneClub` for `MATCHED_WRONG_LEAGUE` rows (creates a separate club, e.g. a reserve side that shares the first team's wiki page).
- `--deactivate-no-league` — `setClubInactive` for `UNASSIGNED` clubs whose Wikipedia article has no league link.
- `--fix-matched-no-wiki` — adds the Wikipedia social link to matched clubs that have none in NLS.

---

## Configuration

Copy `.env.example` to `.env` (gitignored) and fill in `MCP_HTTP_TOKEN` and, for LLM mode, `ANTHROPIC_API_KEY`. The template leaves those two secrets empty and lists every other variable below commented out with its default. `.env` is loaded with `dotenv/config` by `http.ts`, `nls.ts`, the Web API, the Host and the CLI scripts. When the Host spawns `nls.ts`, it also forwards the server's variables from its own environment (see [`stdioServerEnv`](#host)). Claude Code, which reads `.mcp.json`, doesn't read `.env`.

| Variable | Used by | Default |
|----------|---------|---------|
| `ANTHROPIC_API_KEY` | Agent (enables LLM mode) | unset → keyword fallback |
| `NLS_API_BASE_URL` | `lib/nls/config.ts` | `https://nonleaguesocial.co.uk` |
| `WIKIPEDIA_API_URL` | `lib/nls/wikipedia.ts` (REST summary/html) | `https://en.wikipedia.org/api/rest_v1` |
| `WIKIPEDIA_WIKI_URL` | `lib/nls/wikipedia.ts` (rendered articles) | `https://en.wikipedia.org/wiki` |
| `MCP_TRANSPORT` | Host (`http` = HTTP mode) | stdio |
| `MCP_HTTP_BASE_URL` | Host (HTTP mode), Web API | `http://localhost:3000` |
| `PORT` | `src/server/http.ts` | `3000` |
| `MCP_HTTP_HOST` | `src/server/http.ts` (bind address and DNS rebinding host) | `127.0.0.1` |
| `MCP_HTTP_TOKEN` | `src/server/http.ts` (required bearer token); Host (HTTP mode), Web API and `.mcp.json` send it | none: the HTTP server won't start without it |
| `API_PORT` | `src/api/server.ts` | `3001` |
| `DEBUG` | `1` or `true`: `fetchJson` request logging and `bearerAuth` token-check outcomes (`http.ts`), both on stderr | off |

## Testing

Vitest; test files sit next to their source (`foo.ts` → `foo.test.ts`). `pnpm test` runs everything; `pnpm vitest run <file>` runs one file.

**Type checking and build output.** Vitest doesn't type-check, so `pnpm build` does it. The build runs `tsc --noEmit && tsc -p tsconfig.build.json`:
- the first pass type-checks everything in `src/`, tests included, against `tsconfig.json`, so a type error in a test fails the build;
- the second pass emits to `build/` using `tsconfig.build.json`, which extends `tsconfig.json` but excludes `src/**/*.test.ts`, so no test files are compiled.

Leave `tsconfig.json` itself including the tests, so editors and the first pass keep checking them. `tsc` doesn't delete old output, so a checkout built before #40 keeps stale `build/**/*.test.js` until `build/` is deleted.

`vitest.config.ts` also adds `build/**` to Vitest's default `exclude`, which guards against compiled or stale test copies being collected. Keep that entry: without it, any compiled tests in `build/` run a second time, and the extra load pushes `src/server/http.test.ts` (which cold-loads Playwright and the MCP SDK) past Vitest's 5s timeout.

| Test file | Covers |
|-----------|--------|
| `src/lib/generic/fetch-json.test.ts` | Headers, body encoding, `HttpError`, schema parsing, 204 returned as `null` without parsing the body |
| `src/lib/generic/api-call.test.ts` | MCP content-block formatting of results and errors |
| `src/lib/generic/html-extract.test.ts` | Section scoping, sports-table anchor, table exclusions, link resolution, infobox extraction |
| `src/lib/nls/wiki.test.ts`, `wikipedia.test.ts`, `club-pyramid.test.ts` | NLS wiki CRUD, Wikipedia fetchers (including `fetchWikipediaSummary` and URL-to-title extraction), EditClub write-back, GUID encoding in `updateClubPyramid` |
| `src/lib/nls/club-status.test.ts`, `club-clone.test.ts` | GUID encoding in `setClubInactive` and `cloneClub`; `cloneClub` reuses an existing club from grouped search results without writing |
| `src/lib/nls/club-search.test.ts` | `findClubByName`: match inside groups, case-insensitive, no exact match, empty result, path encoding (real `club_search.json` fixture) |
| `src/lib/nls/config.test.ts` | `clubDetailByGuidUrl`: unchanged URL for a real GUID, single encoded segment for `/`, `?`, `#` |
| `src/env-example.test.ts` | `.env.example` exists, lists every `process.env.X` read by non-test `src/` code (set or commented out), and leaves `ANTHROPIC_API_KEY` and `MCP_HTTP_TOKEN` empty |
| `src/lib/nls/nls-yaml.test.ts` | `docs/NLS.yaml` defines every `#/components/schemas/…` it references (no dangling `$ref`) |
| `src/server/tools/nls-tools.test.ts` | Read-only tools: `get_pyramid`, `get_wiki_page`, `get_reference_data`, `club_search`, `club_detail`, `club_detail_by_guid`, `search_pyramids`, `get_wikipedia_summary`; path-segment encoding for `get_wiki_page`, `club_detail` and `club_detail_by_guid`; response validation for the five schema-checked tools (wrong shape → `isError`, unknown fields returned unchanged and in order), using the real-response fixtures in `__fixtures__/`; `get_reference_data` on a 204 returns the explicit no-data result |
| `src/server/http.test.ts` | `createNlsServer()` registers both the NLS and league scraper tools (Express app stubbed, in-memory MCP client); `createMcpExpressApp` and `app.listen` get the same host, `127.0.0.1` by default or `MCP_HTTP_HOST`; `bearerAuth` accepts the right token and rejects a missing header, a wrong token, a different-length token and a token without `Bearer` (`401`, `WWW-Authenticate`, JSON-RPC error); every `/mcp/nls` method is guarded; startup exits without `MCP_HTTP_TOKEN`; with `DEBUG` on, each check outcome is logged, the token never appears, and nothing is logged with `DEBUG` off |
| `src/client/gateway.test.ts` | `mcpHttpAuthHeaders`; `addHttpServer` passes `headers` and `addServer` passes `env` to their transports (SDK client and transports mocked) |
| `src/host/app.test.ts` | `serverPath`: `pnpm exec tsx` for TypeScript sources, `node` for builds; `stdioServerEnv` forwards the four NLS variables and omits unset ones and secrets; `main` passes that `env` to `addServer` (gateway and agent mocked, since `app.ts` runs `main()` on import) |
| `src/server/nls.test.ts` | Importing `nls.ts` loads `dotenv/config` (transport and tools mocked) |
| `src/agent/agent.test.ts` | Keyword fallback: each routing rule, the "only call exposed tools" guard, and that the removed demo keywords no longer call a tool (fake gateway, `ANTHROPIC_API_KEY` unset) |
| `src/api/server.test.ts` | Startup failure handling (exit when the MCP server is unreachable); chat sessions: separate history per `sessionId`, reset of one session only, LRU eviction at 100 sessions, `400` without a valid `sessionId`; the MCP auth headers are passed to `addHttpServer` (Express and `Agent` mocked) |
| `src/scripts/pyramid-wikipedia.test.ts`, `pyramid-wikipedia-clubs.test.ts` | Season-link resolution, section discovery, club matching, wrong-league selection |

Not covered: the LLM path in `agent.ts`, most of `gateway.ts` (only the HTTP headers and stdio `env` are tested), `nls.ts` beyond loading `.env`, the request handling in `http.ts`, the `/api/tools` route, the `club_list` / `clone_club` / `set_club_inactive` / `get_pyramid_wikipedia_section` tools, the main flows of `club-clone.ts` and `club-status.ts` (only GUID encoding and, for `cloneClub`, the existing-club path are tested), the Playwright scrapers and most smaller scripts.

## Troubleshooting

### HTTP MCP: server exits at startup, or clients get `401 Unauthorized`

- **`MCP_HTTP_TOKEN is required` and exit code 1:** set `MCP_HTTP_TOKEN` in `.env` (copy `.env.example` if there is no `.env` yet). Any hard-to-guess value works, e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
- **`401` from the Web API or Host:** they read the same `.env`, so check that it is the same token and was loaded (both import `dotenv/config`). Start the server with `DEBUG=1` to see why each request was rejected: no header means the client has no token, and a mismatch shows the length it sent.
- **Claude Code's `nls` server fails to connect:** `.mcp.json` sends `Bearer ${MCP_HTTP_TOKEN}` from Claude Code's own environment, which doesn't read `.env`. Set `MCP_HTTP_TOKEN` as a user environment variable to the same value and restart Claude Code.


### HTTP MCP: `initialize` works, then `tools/list` hangs or fails

**Symptom.** `connect()` to `/mcp/nls` succeeds, but the next request fails:
- the SDK client's `listTools()` times out with `MCP error -32001: Request timed out`;
- the Web API never logs `Agent ready`;
- a raw `fetch` fails with `Response does not match the HTTP/1.1 protocol (Invalid character in chunk size)`.

**Cause: the environment the processes run in, not this repo.** Responses to requests carrying an `mcp-protocol-version` header were rewritten on their way between the server and the client: `content-length` removed, `transfer-encoding: chunked` inserted, the body left unchunked, so the client couldn't parse it. `initialize` gets through because MCP clients only send that header after initialising. The server's own output is correct: Node's TCP handle writes a valid `content-length` head.

This has only been seen when the server and client were started from an automated agent's shell (Claude Code's Bash tool), including with its sandbox disabled. On the same machine, with the same software running, `pnpm dev:server:http` plus `pnpm dev:api` started from a normal terminal worked (`Agent ready with 14 tools`). Exactly what rewrites the traffic in that environment hasn't been identified.

**How to confirm.**
1. Start `pnpm dev:server:http` and `pnpm dev:api` from your own terminal. If the API logs `Agent ready with 14 tools`, the code is fine; distrust results from the environment that failed.
2. To show the rewriting directly in the failing environment, run a bare `node:http` server there and send it the same `POST` twice, with and without `mcp-protocol-version: 2025-03-26`. If only the request with the header comes back with `transfer-encoding: chunked` and no `content-length`, that environment is interfering.

**Not a fix.** Switching the transport to JSON responses (`enableJsonResponse`) doesn't help, because JSON responses were rewritten too. The stdio transport (`pnpm dev:host`) is unaffected.

## Known gaps and inconsistencies

Found while writing this document. Listed here rather than fixed.

- **NLS REST API calls carry no credentials.** `fetchJson` sends only `Accept` and `Content-Type`, and that includes the write endpoints (`v2/ClubApi/AddClub`, `EditClub`, `AddClubSocial`). So whoever can reach the API can change club data, and there is nowhere to configure a credential if the API starts requiring one. Whether the upstream API is meant to be open needs confirming with its owners. [`NLS-API-AUTH.md`](NLS-API-AUTH.md) proposes a fix: a machine-to-machine API key per client, required by the NLS API on its write endpoints and sent by this repo on NLS requests only.
- **Stored `wikiPageSection` selectors match nothing.** 43 of 51 leagues store an `nth-child` CSS selector written for the old main-article layout; none matches the main article or the season article now. `get_pyramid_wikipedia_section` and the main-article scripts return empty results for them without an error, because an extraction with no matches is not a failure. Either update the values in NLS to stable ones (for example `table.wikitable`, or a season-article heading id) or have the tool use the season-article discovery that `pyramid-wikipedia` already does. See [`wikiPageSection`](#wikipagesection--what-nls-stores-and-which-page-it-is-for).
