export const EN_DASH = "–";
const ENCODED_EN_DASH = "%E2%80%93";

/**
 * The season a run targets when none is given. A season starts on 1 July:
 * on or after it the season is `<year>-<yy+1>`, before it `<year-1>-<yy>`.
 * Uses UTC so the rollover does not depend on the machine's time zone.
 */
export function defaultSeason(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const start = now.getUTCMonth() >= 6 ? year : year - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

/** "2026-27" → ["2026-27", "2026–27"]: the hyphen and en-dash spellings used in article titles. */
export function seasonVariants(season: string): string[] {
  return [season.replace(EN_DASH, "-"), season.replace("-", EN_DASH)];
}

/** "2026-27" → ["2025-26", "2025–26"]; [] when the season string does not parse. */
export function previousSeasonVariants(season: string): string[] {
  const m = /^(\d{4})[-–]\d{2}$/.exec(season);
  if (!m) return [];
  const startYear = parseInt(m[1], 10) - 1;
  const prev = `${startYear}-${String(startYear + 1).slice(-2)}`;
  return [prev, prev.replace("-", EN_DASH)];
}

/**
 * Replace the previous-season substring in a Wikipedia URL with the target season,
 * preserving the original separator style (hyphen, en-dash, or percent-encoded
 * en-dash) and any #fragment. Returns null when no variant occurs in the URL.
 */
export function rewriteSeasonInUrl(url: string, prevVariants: string[], targetSeason: string): string | null {
  for (const prev of prevVariants) {
    const candidates: Array<[string, string]> = [
      [prev, prev.includes(EN_DASH) ? targetSeason.replace("-", EN_DASH) : targetSeason],
      [prev.replace(/[-–]/, ENCODED_EN_DASH), targetSeason.replace("-", ENCODED_EN_DASH)],
    ];
    for (const [from, to] of candidates) {
      if (url.includes(from)) return url.replace(from, to);
    }
  }
  return null;
}

/**
 * Canonical stored name for a season article: a leading `YYYY-YY` becomes `YYYY–YY`
 * (en dash) so hyphen and en-dash titles cannot create two rows. Spaces become underscores.
 */
export function normaliseSeasonTitle(title: string): string {
  return title.trim().replace(/ /g, "_").replace(/^(\d{4})[-–](\d{2})(?=_|$)/, `$1${EN_DASH}$2`);
}
