import * as cheerio from "cheerio";
import { previousSeasonVariants, rewriteSeasonInUrl } from "./season.js";

export function parseWikiUrl(url: string): { base: string; fragment: string | null; cacheKey: string } {
  const [base, fragment] = url.split("#");
  // Normalise: decode percent-encoding then replace en-dash → hyphen so
  // "2025%E2%80%9326_National_League" and "2025-26_National_League" share one cache entry
  const cacheKey = decodeURIComponent(base).replace(/–/g, "-");
  return { base, fragment: fragment ? decodeURIComponent(fragment) : null, cacheKey };
}

export function resolveHref(href: string): string {
  if (href.startsWith("http")) return href;
  if (href.startsWith("//")) return `https:${href}`;
  return `https://en.wikipedia.org${href}`;
}

/**
 * Converts a Wikipedia article title to a normalised slug suitable for
 * substring-matching against decoded href paths. Replaces spaces with
 * underscores, strips any trailing disambiguation suffix of the form
 * `_(…)` (e.g. `_(division)`, `_(association_football)`), then lowercases.
 */
export function normalizeWikiTitle(title: string): string {
  return title
    .replace(/ /g, "_")
    .replace(/_\([^)]+\)$/, "")
    .toLowerCase();
}

// Red links point at articles that do not exist yet
// (e.g. "…?action=edit&redlink=1"); they must never be used as season links.
export function isRedlinkHref(href: string): boolean {
  return href.includes("redlink=1") || href.includes("action=edit");
}

export function findCurrentSeasonLink(html: string, seasonVariants: string[], wikiTitle?: string): string | null {
  const $ = cheerio.load(html);

  let found: string | null = null;
  $("table.infobox td.infobox-full-data").each((_, td) => {
    if (found) return false;
    const $td = $(td);
    if ($td.text().includes("Current:")) {
      $td.find("a[href]").each((_, a) => {
        if (found) return false;
        const href = $(a).attr("href") ?? "";
        const text = $(a).text().trim();
        if (href && !isRedlinkHref(href) && seasonVariants.some((v) => text.includes(v))) {
          found = resolveHref(href);
        }
      });
    }
  });
  if (found) return found;

  $("a[href]").each((_, el) => {
    if (found) return false;
    const href = $(el).attr("href") ?? "";
    const text = $(el).text().trim();
    if (href && !isRedlinkHref(href) && seasonVariants.some((v) => text.includes(v))) {
      if (wikiTitle) {
        const normalizedTitle = normalizeWikiTitle(wikiTitle);
        if (!decodeURIComponent(href).toLowerCase().includes(normalizedTitle)) return;
      }
      found = resolveHref(href);
    }
  });

  return found;
}

// Fallback for articles whose "Current:" link still points at the previous season:
// rewrite that link to the requested season and use it if the page exists.
export async function rewritePreviousSeasonLink(
  html: string,
  wikiTitle: string,
  season: string,
  pageExists: (title: string) => Promise<boolean>,
): Promise<string | null> {
  const prevVariants = previousSeasonVariants(season);
  if (prevVariants.length === 0) return null;
  const prevLink = findCurrentSeasonLink(html, prevVariants, wikiTitle);
  if (!prevLink) return null;
  const rewritten = rewriteSeasonInUrl(prevLink, prevVariants, season);
  if (!rewritten) return null;
  const { base } = parseWikiUrl(rewritten);
  const title = decodeURIComponent(base.split("/wiki/")[1] ?? "");
  if (!title || !(await pageExists(title))) return null;
  return rewritten;
}
