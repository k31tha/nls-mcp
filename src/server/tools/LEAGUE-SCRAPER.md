# League Scraper Tools

MCP tools for scraping club lists from official league websites. Powered by [Playwright](https://playwright.dev) (Chromium) so JS-rendered SPAs are handled correctly.

## Integration with the Pyramid API

The league page URL and CSS selector for each league come from the NLS pyramid data. Use `search_pyramids` first to locate the right league entry, then pass its `websiteClubsPage` to `scrape_league_clubs`:

```
1. search_pyramids({ pyramidStep: 6, leagueName: "Northern Premier League" })
   → [ { leagueName: "Northern Premier League", websiteClubsPage: "https://...", ... } ]

2. scrape_league_clubs({ url: <websiteClubsPage>, selector: "a.club-card" })
   → [ { name: "FC Halifax Town", url: "https://..." }, ... ]
```

The `websiteClubsPage` field on each `PyramidLeagueClubEntity` is the official website URL for that league. Where the league site has a non-standard DOM structure, add a bespoke tool instead (see [Adding a bespoke tool](#adding-a-bespoke-tool)).

## Setup

Install the Chromium browser binary once after `pnpm install`:

```bash
pnpm playwright install chromium
```

## Tools

### `scrape_league_clubs` — generic

Scrapes any league page given a URL and a CSS selector. Use this when the target site has a straightforward DOM structure.

| Input | Type | Required | Description |
|-------|------|----------|-------------|
| `url` | string (URL) | yes | The league website page to scrape |
| `selector` | string | yes | CSS selector targeting each club element |
| `attribute` | string | no | Element property/attribute to use as club name (default: `textContent`) |

**Output:** `{ name: string, url: string \| null }[]`

`url` is populated automatically when the matched element is an `<a>` tag, or contains a child `<a>`. Otherwise it is `null`.

**Examples:**

```
// Target anchor tags directly — name and url both extracted
selector: "a.club-card"

// Target a heading inside a linked card — url comes from the child <a>
selector: "h3.club-name"

// Extract a data attribute as the name
selector: "div.club", attribute: "data-club-name"
```

---

### `get_national_league_clubs` — bespoke

Scrapes a clubs page on the [National League](https://www.thenationalleague.org.uk) website. Each club on those pages is an `a.nlcd__card` linking to the club's own site, with the crest as its image; the name is the crest's `alt` text without the trailing " crest".

| Input | Type | Required | Description |
|-------|------|----------|-------------|
| `url` | string (URL) | yes | The clubs page to scrape, one per competition |

**Output:** `{ url: string, clubs: { name: string, url: string }[] }`. `url` echoes the page scraped. Each club `url` is the club's own website, and cards without a name or an absolute link are dropped.

**Pages:**

```
https://www.thenationalleague.org.uk/clubs/national   // National League (step 5)
https://www.thenationalleague.org.uk/clubs/north      // National League North (step 6)
https://www.thenationalleague.org.uk/clubs/south      // National League South (step 6)
```

For a league in the pyramid data, pass its `websiteClubsPage` from `search_pyramids`. Each page currently lists 24 clubs.

The `league-scraper` script builds these URLs for you: `pnpm league-scraper -- --method national-league --competition north`. The `competition` choice belongs to the script; the tool takes only the URL.

If the tool times out waiting for `a.nlcd__card`, the site's markup has changed again. The selector and the name rule are in `scrapeNationalLeague` and `nationalLeagueClub` in `league-scraper-tools.ts`.

---

## Adding a bespoke tool

Add a new `server.registerTool(...)` call inside `registerLeagueScraperTools` in `league-scraper-tools.ts`. Follow the `get_national_league_clubs` pattern:

1. Launch `chromium` per-call, always `close()` in a `finally` block
2. Use `waitUntil: "networkidle"` and `waitForSelector` before scraping
3. Return `{ name, url }[]` — extract `href` from the nearest `<a>` for `url`
4. Wrap in try/catch and return `isError: true` on failure
