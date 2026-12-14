import "dotenv/config";
import { existsSync, readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import { fileURLToPath } from "url";
import { z } from "zod";
import { fetchJson } from "../lib/generic/fetch-json.js";
import { NLS_API, clubDetailByGuidUrl } from "../lib/nls/config.js";
import { ClubFullDetailSchema } from "../lib/nls/schemas.js";
import { createWikiPage, getWikiPage, updateWikiPageById } from "../lib/nls/wiki.js";
import {
  checkWikipediaContent,
  createPoliteFetch,
  fetchWikipediaRevisionIds,
  readRevisionId,
  wikipediaPageUrl,
  wikipediaTitleFromInput,
  type RevisionInfo,
} from "../lib/nls/wikipedia.js";
import { findCurrentSeasonLink, normalizeWikiTitle, rewritePreviousSeasonLink } from "../lib/nls/season-link.js";
import { defaultSeason, normaliseSeasonTitle, previousSeasonVariants, seasonVariants } from "../lib/nls/season.js";

export const STATE_FILE = "wikipedia-sync-state.json";

export type Scope = "leagues" | "clubs" | "seasons" | "all";
export type ItemKind = "league" | "club" | "season";

export interface SyncArgs {
  scope: Scope;
  season: string | null;
  league: string | null;
  club: string | null;
  force: boolean;
  dryRun: boolean;
  yes: boolean;
  delayMs: number;
  minLength: number;
  /** Most pages to create or update in one run; null = no cap. */
  limit: number | null;
  rebuildClubs: boolean;
  refreshLinks: boolean;
  debug: boolean;
}

const USAGE = `Usage: pnpm wikipedia-sync [options]

Downloads the Wikipedia article for every league, club and season article and stores it in the
NLS WikiPageApi. Only pages whose Wikipedia revision changed are downloaded again.
Without --yes nothing is written: the run only lists what it would do.

  --scope <leagues|clubs|seasons|all>  what to sync (default: all)
  --season <YYYY-YY>                   season for season articles (default: from today's date)
  --league <wikipedia title>           only this league (and its season article)
  --club <name, url name or title>     only this club: "Knaphill FC", knaphill-fc, or Knaphill_F.C. (a title scans every club)
  --force                              re-download everything in scope
  --dry-run                            never write, even with --yes
  --yes                                perform the writes
  --delay-ms <n>                       gap between Wikipedia requests (default 1000)
  --min-length <n>                     reject pages shorter than this (default 20000)
  --limit <n>                          create or update at most n pages this run; the rest wait for the next run
  --refresh-links                      re-read every club's Wikipedia link from NLS instead of using the cached one
  --rebuild-clubs                      rebuild missing club state from the stored page instead of re-downloading
  --debug                              verbose fetch logging

Environment: WIKIPEDIA_CONTACT is added to the User-Agent. NLS_API_BASE_URL selects the NLS target.

Licence: Wikipedia text is CC BY-SA. Any NLS page that displays stored content needs attribution
(the stored page carries its canonical link and revision).`;

export function parseArgs(argv: string[]): SyncArgs {
  const value = (flag: string): string | null => {
    const i = argv.indexOf(flag);
    if (i === -1) return null;
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(`${flag} needs a value`);
    return v;
  };
  const number = (flag: string, fallback: number): number => {
    const v = value(flag);
    if (v === null) return fallback;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) throw new Error(`${flag} must be a non-negative integer`);
    return n;
  };

  const positiveInteger = (flag: string, raw: string): number => {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1) throw new Error(`${flag} must be a positive integer`);
    return n;
  };

  const scope = (value("--scope") ?? "all") as Scope;
  if (!["leagues", "clubs", "seasons", "all"].includes(scope)) throw new Error(`Unknown --scope "${scope}"`);
  const season = value("--season");
  if (season !== null && !/^\d{4}[-–]\d{2}$/.test(season)) throw new Error(`--season must look like 2026-27, got "${season}"`);

  return {
    scope,
    season: season === null ? null : season.replace("–", "-"),
    league: value("--league"),
    club: value("--club"),
    force: argv.includes("--force"),
    dryRun: argv.includes("--dry-run"),
    yes: argv.includes("--yes"),
    delayMs: number("--delay-ms", 1000),
    minLength: number("--min-length", 20_000),
    limit: value("--limit") === null ? null : positiveInteger("--limit", value("--limit")!),
    rebuildClubs: argv.includes("--rebuild-clubs"),
    refreshLinks: argv.includes("--refresh-links"),
    debug: argv.includes("--debug"),
  };
}

/** Which kinds of item a run covers. A single-item filter excludes the other kinds. */
export function selectKinds(args: Pick<SyncArgs, "scope" | "league" | "club">): Record<"leagues" | "clubs" | "seasons", boolean> {
  const wants = (s: Scope) => args.scope === "all" || args.scope === s;
  return {
    leagues: wants("leagues") && !args.club,
    seasons: wants("seasons") && !args.club,
    clubs: wants("clubs") && !args.league,
  };
}

export interface SyncItem {
  /** Name stored in NLS: the Wikipedia title as NLS holds it, underscores kept. */
  name: string;
  /** Title to ask Wikipedia for. */
  wikipediaTitle: string;
  kind: ItemKind;
  /** Season actually fetched, for season articles. */
  season?: string;
}

/** The title NLS holds for a club: the path after /wiki/ of its link. `odd` explains a link that cannot be used. */
export function clubTitleFromLink(link: string): { title: string } | { odd: string } {
  const trimmed = link.trim();
  if (!trimmed) return { odd: "empty link" };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { odd: "not a URL" };
  }
  if (url.hostname !== "en.wikipedia.org" && url.hostname !== "en.m.wikipedia.org") return { odd: `host ${url.hostname}` };
  if (!url.pathname.startsWith("/wiki/")) return { odd: "not an /wiki/ link" };
  if (url.search) return { odd: "has a query string" };
  const title = wikipediaTitleFromInput(trimmed).replace(/ /g, "_");
  return title ? { title } : { odd: "no title" };
}

/** One item per stored name: two NLS records pointing at the same title share a row. */
export function dedupeItems(items: SyncItem[]): SyncItem[] {
  const seen = new Map<string, SyncItem>();
  for (const item of items) if (!seen.has(item.name)) seen.set(item.name, item);
  return [...seen.values()];
}

const sameTitle = (a: string, b: string) => normalizeWikiTitle(a) === normalizeWikiTitle(b);

// --- state file -------------------------------------------------------------------------------

const StateEntrySchema = z.object({
  revisionId: z.number(),
  canonicalTitle: z.string(),
  fetchedAt: z.string(),
  season: z.string().optional(),
  /** NLS WikiPageID, so updates can go by id (page names with & cannot be put in a URL path). */
  wikiPageId: z.number().optional(),
});
const StateSchema = z.object({
  pages: z.record(z.string(), StateEntrySchema),
  /** "<season>|<league title>" → season article found, so title discovery is not repeated. */
  seasonTitles: z.record(z.string(), z.object({ title: z.string(), season: z.string() })),
  /** club GUID → the ClubWikiLink NLS had (null = none), so a rerun does not re-read every club. */
  clubLinks: z.record(z.string(), z.object({ link: z.string().nullable() })).default({}),
});
export type SyncState = z.infer<typeof StateSchema>;
export type StateEntry = z.infer<typeof StateEntrySchema>;

export const emptyState = (): SyncState => ({ pages: {}, seasonTitles: {}, clubLinks: {} });

export function loadState(path = STATE_FILE): SyncState {
  if (!existsSync(path)) return emptyState();
  return StateSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

export function saveState(state: SyncState, path = STATE_FILE): void {
  writeFileSync(path, JSON.stringify(state, null, 2), "utf8");
}

// --- planning ---------------------------------------------------------------------------------

/** What NLS holds for a name that has no state entry. */
export interface StoredInfo {
  revisionId: number | null;
  /** Passes the content guard. */
  valid: boolean;
}

export type PlanAction = "create" | "update" | "skip" | "not-found";

export interface PlanEntry {
  item: SyncItem;
  action: PlanAction;
  reason: string;
  /** Current Wikipedia revision and canonical title, when the page exists. */
  current?: RevisionInfo;
  /** Skip because the stored page is already current: record it in the state file. */
  adopt?: boolean;
}

export interface PlanInput {
  items: SyncItem[];
  state: SyncState;
  /** Stored pages for items with no state entry. null = not in NLS. */
  stored: Map<string, StoredInfo | null>;
  /** Wikipedia revisions keyed by item.wikipediaTitle. Missing key = no such page. */
  current: Map<string, RevisionInfo>;
  force: boolean;
  rebuildClubs: boolean;
}

/** Items that need a look at what NLS stores: those the state file knows nothing about. */
export function itemsNeedingStoredLookup(items: SyncItem[], state: SyncState): SyncItem[] {
  return items.filter((i) => !state.pages[i.name]);
}

export function planSync(input: PlanInput): PlanEntry[] {
  const { state, stored, current, force, rebuildClubs } = input;
  return dedupeItems(input.items).map((item): PlanEntry => {
    const rev = current.get(item.wikipediaTitle);
    if (!rev) return { item, action: "not-found", reason: "no such Wikipedia page" };

    const known = state.pages[item.name];
    const inNls = known ? true : stored.get(item.name) != null;
    const write = (reason: string): PlanEntry => ({ item, action: inNls ? "update" : "create", reason, current: rev });

    if (force) return write("--force");
    if (known) {
      return known.revisionId === rev.revisionId
        ? { item, action: "skip", reason: "unchanged", current: rev }
        : write(`revision ${known.revisionId} → ${rev.revisionId}`);
    }

    const s = stored.get(item.name);
    if (!s) return write("not in NLS");
    if (!s.valid) return write("stored page fails the content guard");
    if (s.revisionId !== rev.revisionId) return write(`revision ${s.revisionId ?? "unknown"} → ${rev.revisionId}`);
    if (item.kind === "club" && !rebuildClubs) return write("no state for club (use --rebuild-clubs to avoid this)");
    return { item, action: "skip", reason: "unchanged (state rebuilt from stored page)", current: rev, adopt: true };
  });
}

/**
 * Keeps the first `limit` creates and updates and defers the rest (they become skips, so the next
 * run picks them up). Pages already up to date do not count against the limit.
 */
export function limitPlan(plan: PlanEntry[], limit: number | null): PlanEntry[] {
  if (limit === null) return plan;
  let writes = 0;
  return plan.map((p) => {
    if (p.action !== "create" && p.action !== "update") return p;
    return ++writes <= limit ? p : { ...p, action: "skip", reason: "deferred by --limit" };
  });
}

export function summarisePlan(plan: PlanEntry[]): Record<PlanAction, number> {
  const counts: Record<PlanAction, number> = { create: 0, update: 0, skip: 0, "not-found": 0 };
  for (const p of plan) counts[p.action]++;
  return counts;
}

// --- season articles --------------------------------------------------------------------------

export interface SeasonDeps {
  /** Revisions (and so existence and canonical title) for titles. */
  lookup: (titles: string[]) => Promise<Map<string, RevisionInfo>>;
  /** Rendered HTML of a league article. */
  fetchHtml: (title: string) => Promise<string>;
}

export interface SeasonArticle {
  /** Canonical title as Wikipedia resolved it, underscores. */
  title: string;
  /** The season the article is for. */
  season: string;
}

const toUnderscores = (title: string) => title.replace(/ /g, "_");

async function findSeasonArticleFor(leagueTitle: string, season: string, deps: SeasonDeps): Promise<string | null> {
  const [hyphen, dash] = seasonVariants(season);
  const candidates = [`${hyphen}_${leagueTitle}`, `${dash}_${leagueTitle}`];
  const found = await deps.lookup(candidates);
  for (const c of candidates) {
    const rev = found.get(c);
    if (rev) return toUnderscores(rev.title);
  }

  const html = await deps.fetchHtml(leagueTitle);
  const exists = async (title: string) => (await deps.lookup([title])).has(title);
  const link =
    findCurrentSeasonLink(html, seasonVariants(season), leagueTitle) ??
    (await rewritePreviousSeasonLink(html, leagueTitle, season, exists));
  if (!link) return null;
  const title = wikipediaTitleFromInput(link.split("#")[0]);
  const rev = (await deps.lookup([title])).get(title);
  return rev ? toUnderscores(rev.title) : null;
}

/**
 * Season article for a league. Tries the requested season, then the previous one, and reports
 * the season actually found so the article is never stored under the wrong season.
 * Returns null when the league has no season article (normal for lower steps).
 */
export async function resolveSeasonArticle(leagueTitle: string, season: string, deps: SeasonDeps): Promise<SeasonArticle | null> {
  const seasons = [season, previousSeasonVariants(season)[0]].filter((s): s is string => Boolean(s));
  for (const s of seasons) {
    const title = await findSeasonArticleFor(leagueTitle, s, deps);
    if (title) return { title, season: s };
  }
  return null;
}

/** Stored name and fetch title for a season article. */
export function seasonItem(article: SeasonArticle): SyncItem {
  const name = normaliseSeasonTitle(article.title);
  return { name, wikipediaTitle: article.title, kind: "season", season: article.season };
}

// --- running ----------------------------------------------------------------------------------

const PyramidLeagueSchema = z.object({
  pyramidId: z.number(),
  leagueName: z.string(),
  pyramidStep: z.number(),
  pyramidStepInactive: z.boolean(),
  wikipedia: z.string().nullable(),
});
const ClubListSchema = z.array(
  z.object({ ClubName: z.string(), UrlFriendlyName: z.string().nullable().optional(), ClubGuid: z.string().nullable(), Active: z.boolean() }).passthrough(),
);

export interface ClubRef {
  ClubName: string;
  UrlFriendlyName?: string | null;
}

export type ClubMatch<T extends ClubRef> = { by: "name" | "url-name"; clubs: T[] } | { by: "title" } | { by: "none" };

/**
 * Resolves a `--club` value. A club name or URL-friendly name narrows the run to those clubs
 * without looking at any other club. Otherwise a value that looks like a Wikipedia title
 * (an underscore or a dot, as in `Woking_F.C.`, or a URL) is matched against every club's link,
 * and anything else is rejected rather than triggering that slow scan.
 */
export function matchClubArg<T extends ClubRef>(clubs: T[], arg: string): ClubMatch<T> {
  const wanted = arg.trim().toLowerCase();
  const byName = clubs.filter((c) => c.ClubName.toLowerCase() === wanted);
  if (byName.length > 0) return { by: "name", clubs: byName };
  const byFriendly = clubs.filter((c) => c.UrlFriendlyName?.toLowerCase() === wanted);
  if (byFriendly.length > 0) return { by: "url-name", clubs: byFriendly };
  return /[_.]/.test(arg) || /^https?:\/\//.test(arg) ? { by: "title" } : { by: "none" };
}

export interface LeagueRef {
  leagueName: string;
  wikipedia: string;
}

export function filterLeagues(leagues: LeagueRef[], league: string | null): LeagueRef[] {
  return league ? leagues.filter((l) => sameTitle(l.wikipedia, league)) : leagues;
}

async function loadLeagues(): Promise<LeagueRef[]> {
  const all = await fetchJson(`${NLS_API.v3}/PyramidApi/Pyramids`, undefined, z.array(PyramidLeagueSchema));
  return all
    .filter((l) => !l.pyramidStepInactive && l.wikipedia !== null)
    .sort((a, b) => a.pyramidStep - b.pyramidStep || a.leagueName.localeCompare(b.leagueName))
    .map((l) => ({ leagueName: l.leagueName, wikipedia: l.wikipedia as string }));
}

export interface ClubToResolve {
  ClubName: string;
  ClubGuid: string;
}

export interface ResolveClubsOptions {
  /** Ignore cached links and read every club again. */
  refresh: boolean;
  /** Reads a club's ClubWikiLink from NLS. */
  fetchLink: (guid: string) => Promise<string | null>;
  /** Called after every `saveEvery` newly read clubs and at the end, so an interrupted run keeps its progress. */
  save?: () => void;
  saveEvery?: number;
  log?: (line: string) => void;
}

/**
 * Turns clubs into sync items using each club's Wikipedia link. Links come from `cache` when present
 * (club detail needs one NLS request per club); anything read is added to it. A club whose read
 * fails is reported and not cached, so the next run tries it again.
 */
export async function resolveClubItems(
  clubs: ClubToResolve[],
  cache: SyncState["clubLinks"],
  report: Report,
  options: ResolveClubsOptions,
): Promise<SyncItem[]> {
  const { refresh, fetchLink, save, saveEvery = 100, log } = options;
  const items: SyncItem[] = [];
  let read = 0;
  for (const club of clubs) {
    try {
      let cached = refresh ? undefined : cache[club.ClubGuid];
      if (!cached) {
        cached = { link: await fetchLink(club.ClubGuid) };
        cache[club.ClubGuid] = cached;
        read++;
        if (read % saveEvery === 0) {
          save?.();
          log?.(`  read ${read} club links from NLS (${clubs.length} clubs in scope)...`);
        }
      }
      if (!cached.link) {
        report.noLink++;
        continue;
      }
      const parsed = clubTitleFromLink(cached.link);
      if ("odd" in parsed) {
        report.oddLinks.push(`${club.ClubName}: ${cached.link} (${parsed.odd})`);
        continue;
      }
      items.push({ name: parsed.title, wikipediaTitle: parsed.title, kind: "club" });
    } catch (err) {
      report.failures.push(`club ${club.ClubName}: ${errorMessage(err)}`);
    }
  }
  if (read > 0) save?.();
  return items;
}

async function loadClubItems(args: SyncArgs, report: Report, state: SyncState): Promise<SyncItem[]> {
  const list = await fetchJson(`${NLS_API.v2}/ClubApi/ClubList`, undefined, ClubListSchema);
  let clubs = list.filter((c) => c.Active && c.ClubGuid);
  let narrowed = false;
  if (args.club) {
    const match = matchClubArg(clubs, args.club);
    if (match.by === "none") {
      throw new Error(`--club "${args.club}" matches no club name or URL-friendly name, and does not look like a Wikipedia title (such as Woking_F.C.)`);
    }
    if (match.by !== "title") {
      clubs = match.clubs;
      narrowed = true;
    }
  }
  const items = await resolveClubItems(
    clubs.map((c) => ({ ClubName: c.ClubName, ClubGuid: c.ClubGuid! })),
    state.clubLinks,
    report,
    {
      refresh: args.refreshLinks,
      fetchLink: async (guid) => (await fetchJson(clubDetailByGuidUrl(guid), undefined, ClubFullDetailSchema)).ClubWikiLink ?? null,
      save: () => saveState(state),
      log: (line) => console.log(line),
    },
  );
  if (!args.club || narrowed) return items;
  const wanted = clubTitleFromLink(args.club);
  const title = "title" in wanted ? wanted.title : args.club;
  const matching = items.filter((i) => sameTitle(i.name, title));
  if (matching.length === 0) throw new Error(`No active club has a Wikipedia link with the title "${title}"`);
  return matching;
}

export interface Report {
  noLink: number;
  oddLinks: string[];
  failures: string[];
  redirects: string[];
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function storedInfoFor(name: string, minLength: number): Promise<StoredInfo | null> {
  const page = await getWikiPage(name);
  if (!page) return null;
  return { revisionId: readRevisionId(page.WikiContent), valid: checkWikipediaContent(page.WikiContent, { minLength }).ok };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.debug) process.env.DEBUG = "1";
  const write = args.yes && !args.dryRun;
  const season = args.season ?? defaultSeason();
  const report: Report = { noLink: 0, oddLinks: [], failures: [], redirects: [] };
  const kinds = selectKinds(args);
  const state = loadState();
  const politeFetch = createPoliteFetch({ delayMs: args.delayMs });

  console.log(`NLS target: ${NLS_API.v3}`);
  console.log(`Mode: ${write ? "WRITE" : "dry run (nothing is written; pass --yes to write)"}  Season: ${season}\n`);

  const needLeagues = kinds.leagues || kinds.seasons;
  const leagues = needLeagues ? filterLeagues(await loadLeagues(), args.league) : [];
  if (args.league && needLeagues && leagues.length === 0) throw new Error(`No active league with Wikipedia title "${args.league}"`);

  const items: SyncItem[] = [];
  if (kinds.leagues) for (const l of leagues) items.push({ name: l.wikipedia, wikipediaTitle: l.wikipedia, kind: "league" });
  if (kinds.clubs) items.push(...(await loadClubItems(args, report, state)));

  let seasonsNotFound = 0;
  if (kinds.seasons) {
    const deps: SeasonDeps = {
      lookup: (titles) => fetchWikipediaRevisionIds(titles, politeFetch),
      fetchHtml: async (title) => {
        const res = await politeFetch(wikipediaPageUrl(title));
        if (!res.ok) throw new Error(`Wikipedia: ${res.status} for "${title}"`);
        return res.text();
      },
    };
    for (const league of leagues) {
      const key = `${season}|${league.wikipedia}`;
      try {
        let article = state.seasonTitles[key];
        if (!article || args.force) {
          const found = await resolveSeasonArticle(league.wikipedia, season, deps);
          if (!found) {
            seasonsNotFound++;
            continue;
          }
          article = found;
          // A previous-season fallback is not cached: the requested season's article may appear later
          if (found.season === season) state.seasonTitles[key] = found;
        }
        items.push(seasonItem(article));
      } catch (err) {
        report.failures.push(`season for ${league.wikipedia}: ${errorMessage(err)}`);
      }
    }
  }

  const unique = dedupeItems(items);
  const current = await fetchWikipediaRevisionIds(unique.map((i) => i.wikipediaTitle), politeFetch);
  for (const item of unique) {
    const rev = current.get(item.wikipediaTitle);
    if (rev && rev.title !== item.wikipediaTitle.replace(/_/g, " ") && item.kind !== "season") report.redirects.push(`${item.name} → ${rev.title}`);
  }

  const stored = new Map<string, StoredInfo | null>();
  const unreadable = new Set<string>();
  for (const item of itemsNeedingStoredLookup(unique, state)) {
    if (!current.has(item.wikipediaTitle)) continue;
    try {
      stored.set(item.name, await storedInfoFor(item.name, args.minLength));
    } catch (err) {
      // Without knowing whether the page exists, planning would wrongly choose "create"
      unreadable.add(item.name);
      report.failures.push(`reading ${item.name} from NLS: ${errorMessage(err)}`);
    }
  }

  const fullPlan = planSync({ items: unique.filter((i) => !unreadable.has(i.name)), state, stored, current, force: args.force, rebuildClubs: args.rebuildClubs });
  const plan = limitPlan(fullPlan, args.limit);
  const deferred = plan.filter((p, i) => p.action !== fullPlan[i].action).length;
  for (const p of plan) if (p.action !== "skip") console.log(`${p.action.padEnd(9)}${p.item.kind.padEnd(8)}${p.item.name}  (${p.reason})`);

  const counts = summarisePlan(plan);
  console.log(`\n${counts.create} to create, ${counts.update} to update, ${counts.skip - deferred} unchanged, ${counts["not-found"]} not found on Wikipedia`);
  if (deferred > 0) console.log(`${deferred} more pages deferred by --limit ${args.limit}; run again to continue`);
  console.log(`${seasonsNotFound} leagues with no season article, ${report.noLink} clubs with no Wikipedia link`);

  if (write) {
    console.log(`\nWriting ${counts.create + counts.update} pages to ${NLS_API.v3} ...`);
    const failures = await applyPlan(plan, state, {
      download: async (title) => {
        const res = await politeFetch(wikipediaPageUrl(title));
        if (!res.ok) throw new Error(`Wikipedia returned ${res.status}`);
        return res.text();
      },
      create: createWikiPage,
      update: async (name, content, knownId) => {
        const id = knownId ?? (await getWikiPage(name))?.WikiPageID;
        if (id === undefined) throw new Error(`"${name}" is not in NLS, cannot update it`);
        return updateWikiPageById(id, name, content);
      },
      save: () => saveState(state),
      log: (line) => console.log(line),
      minLength: args.minLength,
    });
    report.failures.push(...failures);
  }

  if (report.redirects.length) console.log(`\nNLS titles that are Wikipedia redirects (${report.redirects.length}):\n  ${report.redirects.join("\n  ")}`);
  if (report.oddLinks.length) console.log(`\nClub links that were skipped (${report.oddLinks.length}):\n  ${report.oddLinks.join("\n  ")}`);
  if (report.failures.length) {
    console.error(`\n${report.failures.length} failures:\n  ${report.failures.join("\n  ")}`);
    process.exitCode = 1;
  }
}

export interface ApplyDeps {
  download: (title: string) => Promise<string>;
  create: (name: string, content: string) => Promise<{ WikiPageID?: number } | void>;
  /** `knownId` is the page's id from state, when there is one. */
  update: (name: string, content: string, knownId?: number) => Promise<unknown>;
  save: () => void;
  log?: (line: string) => void;
  minLength: number;
}

/**
 * Performs the creates and updates in a plan and records them in `state`. A page that fails to
 * download, fails the content guard or fails to write is reported and never stops the run.
 * Returns the failure messages.
 */
export async function applyPlan(plan: PlanEntry[], state: SyncState, deps: ApplyDeps): Promise<string[]> {
  const failures: string[] = [];
  for (const p of plan) {
    if (p.adopt && p.current) {
      state.pages[p.item.name] = stateEntry(p, p.current.revisionId);
      continue;
    }
    if (p.action !== "create" && p.action !== "update") continue;
    try {
      const html = await deps.download(p.item.wikipediaTitle);
      const guard = checkWikipediaContent(html, { minLength: deps.minLength });
      if (!guard.ok) throw new Error(`content guard: ${guard.reason}`);
      const knownId = state.pages[p.item.name]?.wikiPageId;
      let pageId = knownId;
      if (p.action === "create") pageId = (await deps.create(p.item.name, html))?.WikiPageID ?? pageId;
      else await deps.update(p.item.name, html, knownId);
      state.pages[p.item.name] = stateEntry(p, readRevisionId(html) ?? p.current!.revisionId, pageId);
      deps.save();
      deps.log?.(`  ${p.action}d ${p.item.name}`);
    } catch (err) {
      failures.push(`${p.item.name}: ${errorMessage(err)}`);
    }
  }
  deps.save();
  return failures;
}

function stateEntry(p: PlanEntry, revisionId: number, wikiPageId?: number): StateEntry {
  return {
    revisionId,
    canonicalTitle: p.current?.title ?? p.item.wikipediaTitle,
    fetchedAt: new Date().toISOString(),
    ...(p.item.season ? { season: p.item.season } : {}),
    ...(wikiPageId !== undefined ? { wikiPageId } : {}),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--help")) {
    console.log(USAGE);
  } else {
    main().catch((err: unknown) => {
      console.error("Error:", errorMessage(err));
      console.error(`\n${USAGE}`);
      process.exit(1);
    });
  }
}
