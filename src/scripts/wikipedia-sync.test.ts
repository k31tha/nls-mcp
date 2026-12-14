import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyPlan,
  clubTitleFromLink,
  dedupeItems,
  emptyState,
  filterLeagues,
  itemsNeedingStoredLookup,
  limitPlan,
  loadState,
  matchClubArg,
  parseArgs,
  planSync,
  resolveClubItems,
  resolveSeasonArticle,
  saveState,
  seasonItem,
  selectKinds,
  summarisePlan,
  type PlanInput,
  type SeasonDeps,
  type StoredInfo,
  type SyncItem,
  type SyncState,
} from "./wikipedia-sync.js";

const page = (revision: number, pad = 30_000) => `"wgRevisionId":${revision} mw-parser-output ${"x".repeat(pad)}`;
const league = (name: string): SyncItem => ({ name, wikipediaTitle: name, kind: "league" });
const club = (name: string): SyncItem => ({ name, wikipediaTitle: name, kind: "club" });
const entry = (revisionId: number) => ({ revisionId, canonicalTitle: "x", fetchedAt: "2026-12-14T00:00:00Z" });
const stateWith = (pages: Record<string, number>): SyncState => ({
  pages: Object.fromEntries(Object.entries(pages).map(([k, v]) => [k, entry(v)])),
  seasonTitles: {},
  clubLinks: {},
});

function input(over: Partial<PlanInput> & { items: SyncItem[] }): PlanInput {
  return {
    state: emptyState(),
    stored: new Map<string, StoredInfo | null>(),
    current: new Map(over.items.map((i) => [i.wikipediaTitle, { title: i.wikipediaTitle.replace(/_/g, " "), revisionId: 100 }])),
    force: false,
    rebuildClubs: false,
    ...over,
  };
}

describe("parseArgs", () => {
  it("defaults to all scopes, dry-run semantics and a 1s delay", () => {
    expect(parseArgs([])).toMatchObject({ scope: "all", season: null, yes: false, dryRun: false, delayMs: 1000, minLength: 20_000, force: false });
  });
  it("reads every flag", () => {
    const a = parseArgs(["--scope", "leagues", "--season", "2025-26", "--league", "Isthmian_League", "--force", "--yes", "--delay-ms", "50", "--min-length", "10", "--rebuild-clubs", "--debug"]);
    expect(a).toMatchObject({ scope: "leagues", season: "2025-26", league: "Isthmian_League", force: true, yes: true, delayMs: 50, minLength: 10, rebuildClubs: true, debug: true });
  });
  it("reads --refresh-links", () => {
    expect(parseArgs([]).refreshLinks).toBe(false);
    expect(parseArgs(["--refresh-links"]).refreshLinks).toBe(true);
  });
  it("reads --limit and rejects a non-positive value", () => {
    expect(parseArgs([]).limit).toBeNull();
    expect(parseArgs(["--limit", "10"]).limit).toBe(10);
    expect(() => parseArgs(["--limit", "0"])).toThrow(/positive/);
    expect(() => parseArgs(["--limit", "ten"])).toThrow(/positive/);
  });
  it("normalises an en-dash season to a hyphen", () => {
    expect(parseArgs(["--season", "2025–26"]).season).toBe("2025-26");
  });
  it("rejects an unknown scope, a bad season and a missing value", () => {
    expect(() => parseArgs(["--scope", "everything"])).toThrow(/scope/);
    expect(() => parseArgs(["--season", "next"])).toThrow(/season/);
    expect(() => parseArgs(["--league"])).toThrow(/needs a value/);
  });
});

describe("selectKinds", () => {
  it("covers everything for scope all", () => {
    expect(selectKinds({ scope: "all", league: null, club: null })).toEqual({ leagues: true, seasons: true, clubs: true });
  });
  it("a --league filter excludes clubs", () => {
    expect(selectKinds({ scope: "all", league: "X", club: null })).toEqual({ leagues: true, seasons: true, clubs: false });
  });
  it("a --club filter excludes leagues and seasons", () => {
    expect(selectKinds({ scope: "all", league: null, club: "Y" })).toEqual({ leagues: false, seasons: false, clubs: true });
  });
  it("honours a single scope", () => {
    expect(selectKinds({ scope: "seasons", league: null, club: null })).toEqual({ leagues: false, seasons: true, clubs: false });
  });
});

describe("clubTitleFromLink", () => {
  it("takes the title after /wiki/, decoding percent-encoding and keeping underscores", () => {
    expect(clubTitleFromLink("https://en.wikipedia.org/wiki/FC_Halifax_Town")).toEqual({ title: "FC_Halifax_Town" });
    expect(clubTitleFromLink("https://en.wikipedia.org/wiki/Foo%E2%80%93Bar_F.C.")).toEqual({ title: "Foo–Bar_F.C." });
  });
  it("drops a #fragment", () => {
    expect(clubTitleFromLink("https://en.wikipedia.org/wiki/Woking_F.C.#History")).toEqual({ title: "Woking_F.C." });
  });
  it("accepts the mobile domain", () => {
    expect(clubTitleFromLink("https://en.m.wikipedia.org/wiki/Woking_F.C.")).toEqual({ title: "Woking_F.C." });
  });
  it("flags query strings, other languages and non-URLs as odd", () => {
    expect(clubTitleFromLink("https://en.wikipedia.org/w/index.php?title=Foo")).toHaveProperty("odd");
    expect(clubTitleFromLink("https://fr.wikipedia.org/wiki/Foo")).toHaveProperty("odd");
    expect(clubTitleFromLink("Woking F.C.")).toHaveProperty("odd");
    expect(clubTitleFromLink("  ")).toHaveProperty("odd");
  });
});

describe("filterLeagues", () => {
  const leagues = [
    { leagueName: "A", wikipedia: "National_League_(division)" },
    { leagueName: "B", wikipedia: "Isthmian_League" },
  ];
  it("keeps every league without a filter", () => {
    expect(filterLeagues(leagues, null)).toHaveLength(2);
  });
  it("matches a title with spaces or underscores", () => {
    expect(filterLeagues(leagues, "Isthmian League").map((l) => l.leagueName)).toEqual(["B"]);
  });
});

describe("matchClubArg", () => {
  const clubs = [
    { ClubName: "Knaphill FC", UrlFriendlyName: "knaphill-fc" },
    { ClubName: "Woking", UrlFriendlyName: "woking" },
  ];
  it("matches a club name, ignoring case", () => {
    expect(matchClubArg(clubs, "knaphill fc")).toEqual({ by: "name", clubs: [clubs[0]] });
  });
  it("matches a URL-friendly name", () => {
    expect(matchClubArg(clubs, "knaphill-fc")).toEqual({ by: "url-name", clubs: [clubs[0]] });
  });
  it("treats a value with an underscore or dot as a Wikipedia title", () => {
    expect(matchClubArg(clubs, "Knaphill_F.C.")).toEqual({ by: "title" });
    expect(matchClubArg(clubs, "https://en.wikipedia.org/wiki/Knaphill_F.C.")).toEqual({ by: "title" });
  });
  it("rejects a value that is neither a name nor title-like", () => {
    expect(matchClubArg(clubs, "Knaphill Town")).toEqual({ by: "none" });
  });
});

describe("resolveClubItems", () => {
  const clubs = [
    { ClubName: "Woking", ClubGuid: "g1" },
    { ClubName: "Knaphill FC", ClubGuid: "g2" },
    { ClubName: "No Link FC", ClubGuid: "g3" },
    { ClubName: "Odd FC", ClubGuid: "g4" },
  ];
  const links: Record<string, string | null> = {
    g1: "https://en.wikipedia.org/wiki/Woking_F.C.",
    g2: "https://en.wikipedia.org/wiki/Knaphill_F.C.",
    g3: null,
    g4: "https://fr.wikipedia.org/wiki/Odd",
  };
  const report = () => ({ noLink: 0, oddLinks: [] as string[], failures: [] as string[], redirects: [] as string[] });

  it("reads each club once, builds items, and counts missing and odd links", async () => {
    const fetchLink = vi.fn(async (g: string) => links[g]);
    const r = report();
    const cache = {};
    const items = await resolveClubItems(clubs, cache, r, { refresh: false, fetchLink });
    expect(items.map((i) => i.name)).toEqual(["Woking_F.C.", "Knaphill_F.C."]);
    expect(fetchLink).toHaveBeenCalledTimes(4);
    expect(r.noLink).toBe(1);
    expect(r.oddLinks).toHaveLength(1);
    expect(Object.keys(cache)).toHaveLength(4);
  });

  it("makes no NLS requests for clubs already in the cache", async () => {
    const cache = { g1: { link: links.g1 }, g2: { link: links.g2 }, g3: { link: null }, g4: { link: links.g4 } };
    const fetchLink = vi.fn(async () => "https://en.wikipedia.org/wiki/Should_Not_Be_Used");
    const r = report();
    const items = await resolveClubItems(clubs, cache, r, { refresh: false, fetchLink });
    expect(fetchLink).not.toHaveBeenCalled();
    expect(items.map((i) => i.name)).toEqual(["Woking_F.C.", "Knaphill_F.C."]);
    expect(r.noLink).toBe(1);
  });

  it("only reads the clubs that are not cached yet", async () => {
    const fetchLink = vi.fn(async (g: string) => links[g]);
    await resolveClubItems(clubs, { g1: { link: links.g1 } }, report(), { refresh: false, fetchLink });
    expect(fetchLink.mock.calls.map(([g]) => g)).toEqual(["g2", "g3", "g4"]);
  });

  it("--refresh-links reads every club again and replaces the cached link", async () => {
    const cache: Record<string, { link: string | null }> = { g1: { link: "https://en.wikipedia.org/wiki/Old_Title" } };
    const fetchLink = vi.fn(async (g: string) => links[g]);
    const items = await resolveClubItems(clubs, cache, report(), { refresh: true, fetchLink });
    expect(fetchLink).toHaveBeenCalledTimes(4);
    expect(items[0].name).toBe("Woking_F.C.");
    expect(cache.g1.link).toBe(links.g1);
  });

  it("reports a failed read, does not cache it, and carries on", async () => {
    const fetchLink = vi.fn(async (g: string) => {
      if (g === "g1") throw new Error("500");
      return links[g];
    });
    const r = report();
    const cache: Record<string, { link: string | null }> = {};
    const items = await resolveClubItems(clubs, cache, r, { refresh: false, fetchLink });
    expect(r.failures).toEqual(["club Woking: 500"]);
    expect(cache.g1).toBeUndefined();
    expect(items.map((i) => i.name)).toEqual(["Knaphill_F.C."]);
  });

  it("saves progress every saveEvery reads and once more at the end", async () => {
    const save = vi.fn();
    await resolveClubItems(clubs, {}, report(), { refresh: false, fetchLink: async (g) => links[g], save, saveEvery: 2 });
    expect(save).toHaveBeenCalledTimes(3);
  });

  it("does not save when everything came from the cache", async () => {
    const save = vi.fn();
    await resolveClubItems(clubs, { g1: { link: null }, g2: { link: null }, g3: { link: null }, g4: { link: null } }, report(), { refresh: false, fetchLink: async () => null, save });
    expect(save).not.toHaveBeenCalled();
  });
});

describe("dedupeItems", () => {
  it("shares one row between two items with the same name", () => {
    expect(dedupeItems([club("Woking_F.C."), club("Woking_F.C."), club("Other_F.C.")])).toHaveLength(2);
  });
});

describe("planSync", () => {
  it("skips a page whose stored revision equals Wikipedia's", () => {
    const items = [league("A")];
    const [p] = planSync(input({ items, state: stateWith({ A: 100 }) }));
    expect(p.action).toBe("skip");
  });
  it("updates a page whose revision changed", () => {
    const [p] = planSync(input({ items: [league("A")], state: stateWith({ A: 99 }) }));
    expect(p.action).toBe("update");
  });
  it("creates a page that is not in NLS", () => {
    const [p] = planSync(input({ items: [league("A")], stored: new Map([["A", null]]) }));
    expect(p.action).toBe("create");
  });
  it("updates an existing tiny row that fails the content guard", () => {
    const [p] = planSync(input({ items: [league("National_League_(division)")], stored: new Map([["National_League_(division)", { revisionId: null, valid: false }]]) }));
    expect(p.action).toBe("update");
    expect(p.reason).toMatch(/content guard/);
  });
  it("adopts a current stored page into state instead of downloading it", () => {
    const [p] = planSync(input({ items: [league("A")], stored: new Map([["A", { revisionId: 100, valid: true }]]) }));
    expect(p).toMatchObject({ action: "skip", adopt: true });
  });
  it("re-downloads a club with no state unless --rebuild-clubs is set", () => {
    const stored = new Map([["C", { revisionId: 100, valid: true }]]);
    expect(planSync(input({ items: [club("C")], stored }))[0].action).toBe("update");
    expect(planSync(input({ items: [club("C")], stored, rebuildClubs: true }))[0].action).toBe("skip");
  });
  it("--force rewrites an unchanged page", () => {
    const [p] = planSync(input({ items: [league("A")], state: stateWith({ A: 100 }), force: true }));
    expect(p.action).toBe("update");
  });
  it("reports a title Wikipedia does not have as not-found", () => {
    const [p] = planSync(input({ items: [league("A")], current: new Map() }));
    expect(p.action).toBe("not-found");
  });
  it("plans two items with one title as one download", () => {
    const plan = planSync(input({ items: [club("Woking_F.C."), club("Woking_F.C.")], stored: new Map([["Woking_F.C.", null]]) }));
    expect(plan).toHaveLength(1);
  });
  it("counts actions", () => {
    const plan = planSync(input({ items: [league("A"), league("B")], stored: new Map([["A", null]]), state: stateWith({ B: 100 }) }));
    expect(summarisePlan(plan)).toEqual({ create: 1, update: 0, skip: 1, "not-found": 0 });
  });
});

describe("limitPlan", () => {
  const items = [league("A"), league("B"), league("C"), league("D")];
  // A is current, B and C and D need writing
  const plan = () =>
    planSync(input({ items, state: stateWith({ A: 100, B: 1, C: 1, D: 1 }), current: new Map(items.map((i) => [i.name, { title: i.name, revisionId: i.name === "A" ? 100 : 200 }])) }));

  it("keeps everything when there is no limit", () => {
    expect(limitPlan(plan(), null)).toEqual(plan());
  });
  it("keeps the first n writes and defers the rest as skips", () => {
    const limited = limitPlan(plan(), 2);
    expect(limited.map((p) => p.action)).toEqual(["skip", "update", "update", "skip"]);
    expect(limited[3].reason).toBe("deferred by --limit");
  });
  it("does not count unchanged pages against the limit", () => {
    expect(summarisePlan(limitPlan(plan(), 3)).update).toBe(3);
  });
  it("deferred pages are not written by applyPlan", async () => {
    const d = { download: vi.fn(async () => page(5)), create: vi.fn(), update: vi.fn(async () => {}), save: vi.fn(), minLength: 20_000 };
    await applyPlan(limitPlan(plan(), 1), emptyState(), d);
    expect(d.update).toHaveBeenCalledTimes(1);
  });
});

describe("itemsNeedingStoredLookup", () => {
  it("returns only items the state file does not know", () => {
    expect(itemsNeedingStoredLookup([league("A"), league("B")], stateWith({ A: 1 })).map((i) => i.name)).toEqual(["B"]);
  });
});

describe("resolveSeasonArticle", () => {
  const infobox = (href: string, text: string) =>
    `<html><table class="infobox"><tr><td class="infobox-full-data">Current: <a href="${href}">${text}</a></td></tr></table></html>`;

  /** Wikipedia with the given articles; lookup keys are returned as passed in. */
  function wikipedia(articles: string[], html: Record<string, string> = {}): SeasonDeps & { fetchHtml: ReturnType<typeof vi.fn> } {
    const known = new Set(articles.map((a) => a.replace(/_/g, " ")));
    return {
      lookup: async (titles) =>
        new Map(titles.filter((t) => known.has(t.replace(/_/g, " "))).map((t) => [t, { title: t.replace(/_/g, " "), revisionId: 1 }])),
      fetchHtml: vi.fn(async (t: string) => html[t] ?? "<html></html>"),
    };
  }

  it("finds a season article by title pattern and stores the en-dash name", async () => {
    const deps = wikipedia(["2026–27 Hellenic Football League"]);
    const found = await resolveSeasonArticle("Hellenic_Football_League", "2026-27", deps);
    expect(found).toEqual({ title: "2026–27_Hellenic_Football_League", season: "2026-27" });
    expect(deps.fetchHtml).not.toHaveBeenCalled();
  });

  it("gives one stored name whether the article was reached by hyphen or en dash", async () => {
    const viaHyphen = await resolveSeasonArticle("Hellenic_Football_League", "2024-25", wikipedia(["2024-25 Hellenic Football League"]));
    const viaDash = await resolveSeasonArticle("Hellenic_Football_League", "2024-25", wikipedia(["2024–25 Hellenic Football League"]));
    expect(seasonItem(viaHyphen!).name).toBe("2024–25_Hellenic_Football_League");
    expect(seasonItem(viaDash!).name).toBe(seasonItem(viaHyphen!).name);
  });

  it("falls back to the previous season and reports the season actually fetched", async () => {
    const found = await resolveSeasonArticle("X_League", "2026-27", wikipedia(["2025–26 X League"]));
    expect(found).toEqual({ title: "2025–26_X_League", season: "2025-26" });
    expect(seasonItem(found!)).toMatchObject({ name: "2025–26_X_League", season: "2025-26" });
  });

  it("returns null, not an error, when a league has no season article", async () => {
    expect(await resolveSeasonArticle("Lower_League", "2026-27", wikipedia([]))).toBeNull();
  });

  it("resolves National League North and South to one article", async () => {
    const article = "2024–25_National_League";
    const href = (section: string) => `/wiki/2024%E2%80%9325_National_League#${section}`;
    const deps = wikipedia([article], {
      National_League_North: infobox(href("National_League_North"), "2024–25"),
      National_League_South: infobox(href("National_League_South"), "2024–25"),
    });
    const north = await resolveSeasonArticle("National_League_North", "2024-25", deps);
    const south = await resolveSeasonArticle("National_League_South", "2024-25", deps);
    expect(dedupeItems([seasonItem(north!), seasonItem(south!)])).toHaveLength(1);
    expect(seasonItem(north!).name).toBe(article);
  });
});

describe("applyPlan", () => {
  const plan = (items: SyncItem[], action: "create" | "update" = "create") =>
    planSync(input({ items, stored: new Map(items.map((i) => [i.name, action === "create" ? null : { revisionId: 1, valid: true }])) }));

  const deps = (download: (t: string) => Promise<string>) => ({
    download,
    create: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    save: vi.fn(),
    minLength: 20_000,
  });

  it("creates new pages and records their revision in state", async () => {
    const d = deps(async () => page(555));
    const state = emptyState();
    const failures = await applyPlan(plan([league("A")]), state, d);
    expect(failures).toEqual([]);
    expect(d.create).toHaveBeenCalledWith("A", expect.any(String));
    expect(state.pages.A.revisionId).toBe(555);
  });

  it("uses update for an existing page", async () => {
    const d = deps(async () => page(555));
    await applyPlan(plan([league("A")], "update"), emptyState(), d);
    expect(d.update).toHaveBeenCalledTimes(1);
    expect(d.create).not.toHaveBeenCalled();
  });

  it.each([
    ["a 4-character body", "null"],
    ["a 429 error page", "Too Many Requests"],
    ["a page without wgRevisionId", `mw-parser-output ${"x".repeat(30_000)}`],
  ])("never writes %s", async (_label, body) => {
    const d = deps(async () => body);
    const state = emptyState();
    const failures = await applyPlan(plan([league("A")]), state, d);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/content guard/);
    expect(d.create).not.toHaveBeenCalled();
    expect(d.update).not.toHaveBeenCalled();
    expect(state.pages.A).toBeUndefined();
  });

  it("carries on after one page fails and returns the failure", async () => {
    const d = deps(async (title) => {
      if (title === "A") throw new Error("Wikipedia returned 429");
      return page(7);
    });
    const failures = await applyPlan(plan([league("A"), league("B")]), emptyState(), d);
    expect(failures).toEqual(["A: Wikipedia returned 429"]);
    expect(d.create).toHaveBeenCalledWith("B", expect.any(String));
  });

  it("records the WikiPageID returned by a create and passes it to the next update", async () => {
    const name = "Dagenham_&_Redbridge_F.C.";
    const state = emptyState();
    const d = { ...deps(async () => page(1)), create: vi.fn(async () => ({ WikiPageID: 77 })) };
    await applyPlan(plan([club(name)]), state, d);
    expect(state.pages[name].wikiPageId).toBe(77);

    const d2 = deps(async () => page(2));
    const updatePlan = planSync(input({ items: [club(name)], state: { ...state, pages: { [name]: { ...state.pages[name], revisionId: 1 } } } }));
    await applyPlan(updatePlan, state, d2);
    expect(d2.update).toHaveBeenCalledWith(name, expect.any(String), 77);
    expect(state.pages[name].wikiPageId).toBe(77);
  });

  it("records an adopted page in state without downloading", async () => {
    const d = deps(async () => {
      throw new Error("should not download");
    });
    const state = emptyState();
    const p = planSync(input({ items: [league("A")], stored: new Map([["A", { revisionId: 100, valid: true }]]) }));
    expect(await applyPlan(p, state, d)).toEqual([]);
    expect(state.pages.A.revisionId).toBe(100);
  });

  it("writes nothing for skipped and not-found entries", async () => {
    const d = deps(async () => page(1));
    const p = planSync(input({ items: [league("A"), league("B")], state: stateWith({ A: 100 }), current: new Map([["A", { title: "A", revisionId: 100 }]]) }));
    await applyPlan(p, emptyState(), d);
    expect(d.create).not.toHaveBeenCalled();
    expect(d.update).not.toHaveBeenCalled();
  });

  it("records a season's fetched season in state", async () => {
    const item: SyncItem = { name: "2025–26_X", wikipediaTitle: "2025–26_X", kind: "season", season: "2025-26" };
    const state = emptyState();
    await applyPlan(plan([item]), state, deps(async () => page(9)));
    expect(state.pages["2025–26_X"].season).toBe("2025-26");
  });
});

describe("state file", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("returns empty state when the file is missing", () => {
    dir = mkdtempSync(join(tmpdir(), "wpsync-"));
    expect(loadState(join(dir, "none.json"))).toEqual(emptyState());
  });

  it("loads a state file written before the club link cache existed", () => {
    dir = mkdtempSync(join(tmpdir(), "wpsync-"));
    const path = join(dir, "old.json");
    writeFileSync(path, JSON.stringify({ pages: {}, seasonTitles: {} }));
    expect(loadState(path).clubLinks).toEqual({});
  });

  it("round-trips through save and load", () => {
    dir = mkdtempSync(join(tmpdir(), "wpsync-"));
    const path = join(dir, "state.json");
    const state = stateWith({ A: 5 });
    state.seasonTitles["2026-27|A"] = { title: "2026–27_A", season: "2026-27" };
    saveState(state, path);
    expect(loadState(path)).toEqual(state);
  });
});
