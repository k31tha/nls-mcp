# Authenticating writes to the NLS REST API

Status: **proposal**. Nothing here is implemented yet.

This note is for two groups:
- the maintainers of the NLS REST API (`nonleaguesocial.co.uk`), who would make the server-side change;
- contributors to this repo, who would make the matching client change.

## The problem

The NLS REST API accepts writes with no credentials. `docs/NLS.yaml` declares `security: []` and defines no security schemes, and this repo's `fetchJson` sends only `Accept` and `Content-Type`.

These are the write endpoints this repo calls:

| Endpoint | Effect | Called from | Reachable through the MCP server |
|----------|--------|-------------|----------------------------------|
| `POST /api/v2/ClubApi/AddClub` | Creates a club | `src/lib/nls/club-clone.ts` (`cloneClub`); `src/scripts/pyramid-wikipedia-clubs.ts` (`--add-wiki-only`) | Yes, `clone_club` |
| `POST /api/v2/ClubApi/AddClubSocial` | Adds a social or wiki link to a club | `club-clone.ts`; `pyramid-wikipedia-clubs.ts`; `src/scripts/wikipedia-club-check.ts` | Yes, `clone_club` |
| `POST /api/v2/ClubApi/EditClub` | Replaces the whole club record with the request body | `src/lib/nls/club-status.ts` (`setClubInactive`); `src/lib/nls/club-pyramid.ts` (`updateClubPyramid`) | Yes, `set_club_inactive`, `clone_club` |
| `POST /api/v3/WikiPageApi/WikiPages`, `…/WikiPages/{name}` | Creates or updates an NLS wiki page | `src/lib/nls/wiki.ts` (`wiki` script) | No |

`EditClub` is the most exposed: an unauthenticated caller can overwrite or blank any club. `POST /api/ClubApi/UpdateClubPyramid` exists in the spec but this repo doesn't call it, because it fails server-side.

Inside this repo, the MCP write tools are guarded by the `MCP_HTTP_TOKEN` bearer token on `/mcp/nls`. That only protects this server. Anyone who can reach the NLS API directly can still write.

## Recommendation: a machine-to-machine API key

Every caller in this repo (the MCP server, the CLI scripts, and the Agent through the tools) is a backend process acting on its own behalf. No person signs in to the NLS API through this code, so an identity provider such as Keycloak isn't needed. A static API key per client is enough.

| | Static API key per client (recommended) | OAuth2 client credentials (Keycloak, Entra ID, Auth0, …) |
|---|---|---|
| Client sends | `X-Api-Key: <key>` on each write request | A short-lived JWT, fetched with `client_id`/`client_secret` and refreshed before expiry |
| NLS API checks | The header against stored (hashed) keys | The JWT's signature, issuer, audience and scopes |
| Change in this repo | One header from `src/lib/nls/config.ts` | Token fetch, cache and refresh code, plus two secrets |
| Expiry and scopes | Manual rotation; scopes only if built | Built in |
| Infrastructure | None | An identity provider to run and secure |

Both arrive as a header that the server validates. Starting with API keys therefore doesn't block a later move to client credentials.

### When to revisit

Move to OAuth2 or OIDC, with Keycloak or another identity provider, if any of these become true:
- people already sign in to the NLS site, so its identity provider could issue machine tokens at little extra cost;
- you need to know **which person** made a change, not just which client. For example, if the web chat lets several people make edits, delegated user tokens are needed and a shared machine key loses that information;
- there are many third-party clients, or a compliance rule requires short-lived, scoped tokens and central revocation.

## Changes on the NLS API server

These are made in the NLS API codebase, not in this repo.

1. Require the API key on the four write endpoints above, and answer `401` without a valid key. `GET` endpoints can stay public if that is intended.
2. Store keys hashed, compare them in constant time, and allow one key per client so each can be revoked on its own. Suggested clients: this MCP server, and the bulk-write scripts.
3. If keys can be scoped, give each client only what it needs. Today the MCP server needs club writes (`clone_club`, `set_club_inactive`); only the `wiki` script needs wiki writes.
4. Declare the scheme in the OpenAPI spec: a `components.securitySchemes` entry (e.g. `type: apiKey, in: header, name: X-Api-Key`) and `security` on the write operations, in place of the top-level `security: []`.

The spec is generated from `NLS.DataContracts` and errors come back as `fluentErrors`, which suggests ASP.NET with FluentValidation. If so, an authorization policy or an API-key filter on the write actions is the usual approach. This hasn't been checked against the NLS API source.

## Changes in this repo

1. **Send the key on NLS requests only.** All NLS calls go through `fetchJson` (`src/lib/generic/fetch-json.ts`).
   - Give it an optional `headers` field.
   - Have `src/lib/nls/config.ts` own the key, through a helper such as `nlsAuthHeaders()` that reads `NLS_API_KEY` and applies only to URLs under `NLS_ROOT`.
   - `fetchJson` is generic, so the key must never go to other hosts such as Wikipedia.
2. **Make the key available to every process that calls NLS.**
   - Add `NLS_API_KEY=` (empty) to `.env.example`. `src/env-example.test.ts` fails until it is listed.
   - Add `NLS_API_KEY` to `NLS_SERVER_ENV_VARS` in `src/host/app.ts`. Otherwise the stdio server never receives it: that list deliberately keeps secrets out of the child process, and this is one secret the child needs.
   - The HTTP server and the CLI scripts already load `.env`. Claude Code needs nothing: it talks to the MCP server, not to NLS.
3. **Keep the key out of logs and tool output.** `fetchJson`'s `DEBUG` log prints the URL and body, not headers; keep it that way. Tool results contain only response bodies.
4. **Tests.**
   - The header is sent on NLS URLs.
   - It is never sent to other origins.
   - Requests are unchanged when `NLS_API_KEY` is unset.
5. **Docs.**
   - Copy the server's `securitySchemes` into `docs/NLS.yaml`.
   - In `docs/CODEBASE.md`, update the connectivity diagram and credential table, the Configuration table, and the known gap.

## Rollout order

1. Ship the client change here first, while the key is still optional on the server. Requests then carry the key, and the server can log which clients send it.
2. Issue keys and set `NLS_API_KEY` wherever this repo runs.
3. Make the key required on the server.

Reversing steps 1 and 3 breaks `clone_club`, `set_club_inactive` and the write scripts with `401` until this repo catches up.

## Open questions

- Who maintains the NLS API, and are the write endpoints meant to be open?
- Should reads stay public?
- Does the NLS site already have an identity provider for its users? If so, that changes the recommendation above.
