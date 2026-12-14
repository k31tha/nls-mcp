import { z } from "zod";
export { extractTextBySelector, extractWikipediaSection, extractClubLeagueFromWikiPage, extractClubWebsiteFromWikiPage } from "../generic/html-extract.js";
export type { WikipediaSectionResult, WikipediaLink } from "../generic/html-extract.js";

const WIKIPEDIA_BASE = process.env.WIKIPEDIA_API_URL ?? "https://en.wikipedia.org/api/rest_v1";
const WIKIPEDIA_SUMMARY = `${WIKIPEDIA_BASE}/page/summary`;
const WIKIPEDIA_HTML = `${WIKIPEDIA_BASE}/page/html`;
const WIKIPEDIA_WIKI = process.env.WIKIPEDIA_WIKI_URL ?? "https://en.wikipedia.org/wiki";

const WikipediaSummarySchema = z.object({
  title: z.string(),
  extract: z.string(),
});

export async function fetchWikipediaPage(name: string): Promise<string> {
  const url = `${WIKIPEDIA_SUMMARY}/${encodeURIComponent(name)}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Wikipedia: ${response.status} ${response.statusText} for "${name}"`);
  }
  const { extract } = WikipediaSummarySchema.parse(await response.json());
  return extract;
}

/**
 * Accepts an article title ("Woking F.C.") or an article URL such as a club's ClubWikiLink
 * ("https://en.wikipedia.org/wiki/Woking_F.C.") and returns the title for the summary API.
 * Only the title is taken from a URL: the request still goes to WIKIPEDIA_API_URL.
 */
export function wikipediaTitleFromInput(input: string): string {
  const trimmed = input.trim();
  try {
    const url = new URL(trimmed);
    if (/(^|\.)wikipedia\.org$/.test(url.hostname) && url.pathname.startsWith("/wiki/")) {
      return decodeURIComponent(url.pathname.slice("/wiki/".length));
    }
  } catch {
    // not a URL: treat it as a title
  }
  return trimmed;
}

export interface WikipediaSummary {
  title: string;
  extract: string;
  url: string;
}

/** Lead-section summary of a Wikipedia article, from its title or article URL. */
export async function fetchWikipediaSummary(input: string): Promise<WikipediaSummary> {
  const name = wikipediaTitleFromInput(input);
  const url = `${WIKIPEDIA_SUMMARY}/${encodeURIComponent(name)}`;
  const response = await fetch(url, { headers: { "User-Agent": "nls-mcp" } });
  if (!response.ok) {
    throw new Error(`Wikipedia: ${response.status} ${response.statusText} for "${name}"`);
  }
  const { title, extract } = WikipediaSummarySchema.parse(await response.json());
  return { title, extract, url: `${WIKIPEDIA_WIKI}/${encodeURIComponent(title.replace(/ /g, "_"))}` };
}

export async function fetchWikipediaHtml(name: string): Promise<string> {
  const url = `${WIKIPEDIA_HTML}/${encodeURIComponent(name)}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Wikipedia: ${response.status} ${response.statusText} for "${name}"`);
  }
  return response.text();
}

/** URL of the rendered /wiki/ page for a title (underscores or spaces). */
export function wikipediaPageUrl(title: string): string {
  return `${WIKIPEDIA_WIKI}/${encodeURIComponent(title.replace(/ /g, "_"))}`;
}

export async function fetchWikipediaPageHtml(name: string): Promise<string> {
  const url = `${WIKIPEDIA_WIKI}/${encodeURIComponent(name)}`;
  const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!response.ok) {
    throw new Error(`Wikipedia: ${response.status} ${response.statusText} for "${name}"`);
  }
  return response.text();
}

export async function fetchWikipediaPageHtmlByUrl(url: string): Promise<string> {
  const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!response.ok) {
    throw new Error(`Wikipedia: ${response.status} ${response.statusText} for "${url}"`);
  }
  return response.text();
}


const WIKIPEDIA_ACTION_API = process.env.WIKIPEDIA_ACTION_API_URL ?? "https://en.wikipedia.org/w/api.php";

/** User-Agent for sync requests; the contact address comes from WIKIPEDIA_CONTACT and is never hard-coded. */
export function wikipediaUserAgent(contact: string | undefined = process.env.WIKIPEDIA_CONTACT): string {
  return contact ? `nls-mcp-wikipedia-sync (${contact})` : "nls-mcp-wikipedia-sync";
}

export interface PoliteFetchOptions {
  /** Minimum gap between requests, in ms. Default 1000. */
  delayMs?: number;
  /** Retries after a 429 or 5xx. Default 4. */
  maxRetries?: number;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  userAgent?: string;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Seconds or HTTP-date → ms; null when absent or unparseable. */
function retryAfterMs(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

/**
 * Builds a fetch that sends the sync User-Agent, spaces requests by `delayMs`, and retries
 * 429 and 5xx responses with exponential backoff (honouring Retry-After). Non-retryable
 * responses, and the last response once retries run out, are returned for the caller to check.
 */
export function createPoliteFetch(options: PoliteFetchOptions = {}): (url: string) => Promise<Response> {
  const { delayMs = 1000, maxRetries = 4, fetchFn = fetch, sleep = defaultSleep } = options;
  const userAgent = options.userAgent ?? wikipediaUserAgent();
  let lastRequestAt = 0;

  return async (url) => {
    for (let attempt = 0; ; attempt++) {
      const wait = lastRequestAt + delayMs - Date.now();
      if (wait > 0) await sleep(wait);
      lastRequestAt = Date.now();
      const response = await fetchFn(url, { headers: { "User-Agent": userAgent } });
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= maxRetries) return response;
      await sleep(retryAfterMs(response.headers.get("Retry-After")) ?? 1000 * 2 ** attempt);
    }
  };
}

export interface RevisionInfo {
  /** Canonical title after redirects, with spaces as Wikipedia returns it. */
  title: string;
  revisionId: number;
}

const RevisionPageSchema = z.object({
  title: z.string(),
  missing: z.unknown().optional(),
  revisions: z.array(z.object({ revid: z.number() })).optional(),
});

const RevisionQuerySchema = z.object({
  query: z.object({
    normalized: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
    redirects: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
    // formatversion=2 returns an array; accept the legacy keyed object too
    pages: z.union([z.array(RevisionPageSchema), z.record(z.string(), RevisionPageSchema)]),
  }),
});

const REVISION_BATCH_SIZE = 50;

/**
 * Current revision ids for many titles, 50 per Action API request (`redirects=1`).
 * Result keys are the titles as passed in (underscores or spaces); a title that resolves to a
 * missing page is absent from the map.
 */
export async function fetchWikipediaRevisionIds(
  titles: string[],
  doFetch: (url: string) => Promise<Response> = createPoliteFetch(),
): Promise<Map<string, RevisionInfo>> {
  const result = new Map<string, RevisionInfo>();
  for (let i = 0; i < titles.length; i += REVISION_BATCH_SIZE) {
    const batch = titles.slice(i, i + REVISION_BATCH_SIZE);
    const params = new URLSearchParams({
      action: "query",
      prop: "revisions",
      rvprop: "ids",
      redirects: "1",
      format: "json",
      formatversion: "2",
      titles: batch.map((t) => t.replace(/_/g, " ")).join("|"),
    });
    const response = await doFetch(`${WIKIPEDIA_ACTION_API}?${params}`);
    if (!response.ok) throw new Error(`Wikipedia: ${response.status} ${response.statusText} for revision query`);
    const { query } = RevisionQuerySchema.parse(await response.json());

    const toCanonical = new Map<string, string>();
    for (const n of query.normalized ?? []) toCanonical.set(n.from, n.to);
    for (const r of query.redirects ?? []) toCanonical.set(r.from, r.to);

    const pages = Array.isArray(query.pages) ? query.pages : Object.values(query.pages);
    const byTitle = new Map(pages.map((p) => [p.title, p]));

    for (const original of batch) {
      let title = original.replace(/_/g, " ");
      // normalisation then redirect; follow chains defensively
      for (let hop = 0; hop < 5 && toCanonical.has(title); hop++) title = toCanonical.get(title)!;
      const page = byTitle.get(title);
      const revisionId = page?.revisions?.[0]?.revid;
      if (page && !page.missing && revisionId !== undefined) result.set(original, { title, revisionId });
    }
  }
  return result;
}

/** The Wikipedia revision id embedded in a rendered /wiki/ page (`"wgRevisionId":123`), or null. */
export function readRevisionId(html: string): number | null {
  const m = /"wgRevisionId":\s*(\d+)/.exec(html);
  return m ? parseInt(m[1], 10) : null;
}

export type ContentCheck = { ok: true } | { ok: false; reason: string };

/** Guard before storing a page: long enough, and recognisably a rendered article with a revision id. */
export function checkWikipediaContent(html: string, options: { minLength?: number } = {}): ContentCheck {
  const { minLength = 20_000 } = options;
  if (html.length < minLength) return { ok: false, reason: `too short (${html.length} < ${minLength} characters)` };
  if (!html.includes('"wgRevisionId"')) return { ok: false, reason: "no wgRevisionId marker" };
  if (!html.includes("mw-parser-output")) return { ok: false, reason: "no mw-parser-output marker" };
  return { ok: true };
}
