import { describe, it, expect } from "vitest";
import {
  selectWrongLeagueFixes,
  matchNlsClub,
  buildNlsIndexes,
  type WrongLeagueCandidate,
  type NLSClub,
} from "./pyramid-wikipedia-clubs.js";

function candidate(overrides: Partial<WrongLeagueCandidate> = {}): WrongLeagueCandidate {
  return {
    guid: "guid-1",
    clubName: "Example Town FC",
    fromLeague: "Wessex Football League Premier Division",
    fromStep: 5,
    toLeague: "Southern League Division One South",
    toStep: 4,
    toPyramidId: 42,
    disableAutoUpdate: false,
    active: true,
    ...overrides,
  };
}

describe("selectWrongLeagueFixes", () => {
  it("returns a plain candidate as eligible", () => {
    const { eligible, skipped } = selectWrongLeagueFixes([candidate()], { bulk: false });
    expect(eligible).toHaveLength(1);
    expect(skipped).toHaveLength(0);
  });

  it("returns empty results for empty input", () => {
    const { eligible, skipped } = selectWrongLeagueFixes([], { bulk: true });
    expect(eligible).toHaveLength(0);
    expect(skipped).toHaveLength(0);
  });

  it("skips a DisableAutoUpdate club in interactive mode", () => {
    const { eligible, skipped } = selectWrongLeagueFixes([candidate({ disableAutoUpdate: true })], { bulk: false });
    expect(eligible).toHaveLength(0);
    expect(skipped[0].reason).toContain("DisableAutoUpdate");
  });

  it("skips a DisableAutoUpdate club in bulk mode", () => {
    const { eligible, skipped } = selectWrongLeagueFixes([candidate({ disableAutoUpdate: true })], { bulk: true });
    expect(eligible).toHaveLength(0);
    expect(skipped[0].reason).toContain("DisableAutoUpdate");
  });

  it("skips a candidate whose target league has no pyramidId", () => {
    const { eligible, skipped } = selectWrongLeagueFixes([candidate({ toPyramidId: "" })], { bulk: false });
    expect(eligible).toHaveLength(0);
    expect(skipped[0].reason).toContain("no pyramidId");
  });

  it("collapses duplicate rows for the same club and target league to one eligible entry", () => {
    // South West Peninsula pages list the same club twice via the double-section quirk
    const { eligible, skipped } = selectWrongLeagueFixes([candidate(), candidate()], { bulk: true });
    expect(eligible).toHaveLength(1);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].reason).toContain("duplicate");
  });

  it("skips both rows in bulk mode when the same club targets two different leagues", () => {
    const rows = [
      candidate({ toLeague: "League A" }),
      candidate({ toLeague: "League B" }),
    ];
    const { eligible, skipped } = selectWrongLeagueFixes(rows, { bulk: true });
    expect(eligible).toHaveLength(0);
    expect(skipped).toHaveLength(2);
    expect(skipped.every(({ reason }) => reason.includes("ambiguous"))).toBe(true);
  });

  it("keeps both rows eligible in interactive mode when the same club targets two different leagues", () => {
    const rows = [
      candidate({ toLeague: "League A" }),
      candidate({ toLeague: "League B" }),
    ];
    const { eligible, skipped } = selectWrongLeagueFixes(rows, { bulk: false });
    expect(eligible).toHaveLength(2);
    expect(skipped).toHaveLength(0);
  });

  it("skips an inactive club in bulk mode", () => {
    const { eligible, skipped } = selectWrongLeagueFixes([candidate({ active: false })], { bulk: true });
    expect(eligible).toHaveLength(0);
    expect(skipped[0].reason).toContain("not active");
  });

  it("keeps an inactive club eligible in interactive mode", () => {
    const { eligible, skipped } = selectWrongLeagueFixes([candidate({ active: false })], { bulk: false });
    expect(eligible).toHaveLength(1);
    expect(skipped).toHaveLength(0);
  });

  it("treats null active as not active in bulk mode", () => {
    const { eligible } = selectWrongLeagueFixes([candidate({ active: null })], { bulk: true });
    expect(eligible).toHaveLength(0);
  });

  it("processes independent clubs independently", () => {
    const rows = [
      candidate({ guid: "guid-1" }),
      candidate({ guid: "guid-2", disableAutoUpdate: true }),
      candidate({ guid: "guid-3", clubName: "Other Club" }),
    ];
    const { eligible, skipped } = selectWrongLeagueFixes(rows, { bulk: true });
    expect(eligible.map((c) => c.guid)).toEqual(["guid-1", "guid-3"]);
    expect(skipped.map(({ candidate: c }) => c.guid)).toEqual(["guid-2"]);
  });
});

function nlsClub(overrides: Partial<NLSClub> = {}): NLSClub {
  return {
    guid: "guid-1",
    name: "Example Town FC",
    wikiUrl: null,
    assignedLeague: null,
    assignedStep: null,
    active: true,
    disableAutoUpdate: false,
    nlsStatus: "",
    ...overrides,
  };
}

function match(wikiUrl: string, wikiName: string, leagueName: string, clubs: NLSClub[]) {
  const { allByUrl, allByStrippedUrl, allByStrippedName } = buildNlsIndexes(clubs);
  const assignedNlsClubs = clubs.filter((c) => c.assignedLeague === leagueName);
  return matchNlsClub(wikiUrl, wikiName, leagueName, assignedNlsClubs, allByUrl, allByStrippedUrl, allByStrippedName);
}

describe("matchNlsClub — punctuation-folded matching", () => {
  it("matches via URL when NLS stores the wiki link percent-encoded and wiki HTML gives the literal character", () => {
    // Confirmed against live NLS data: ClubWikiLink is stored as
    // ".../Dagenham_%26_Redbridge_F.C." while the scraper extracts the
    // literal "&" from decoded HTML — same URL, different encoding.
    const club = nlsClub({
      guid: "dagenham",
      name: "Dagenham and Redbridge FC",
      wikiUrl: "https://en.wikipedia.org/wiki/Dagenham_%26_Redbridge_F.C.",
      assignedLeague: "National League South",
      assignedStep: 2,
    });
    const result = match(
      "https://en.wikipedia.org/wiki/Dagenham_&_Redbridge_F.C.",
      "Dagenham & Redbridge",
      "National League South",
      [club],
    );
    expect(result?.guid).toBe("dagenham");
  });

  it("matches via URL when NLS stores an apostrophe percent-encoded", () => {
    // Confirmed against live NLS data: ClubWikiLink is
    // ".../Bishop%27s_Stortford_F.C." vs the scraper's literal "'".
    const club = nlsClub({
      guid: "bishops-stortford",
      name: "Bishops Stortford",
      wikiUrl: "https://en.wikipedia.org/wiki/Bishop%27s_Stortford_F.C.",
      assignedLeague: "National League",
      assignedStep: 1,
    });
    const result = match(
      "https://en.wikipedia.org/wiki/Bishop's_Stortford_F.C.",
      "Bishop's Stortford",
      "National League",
      [club],
    );
    expect(result?.guid).toBe("bishops-stortford");
  });

  it('falls back to a folded name match when the wiki link is missing and NLS spells "&" as "and"', () => {
    const club = nlsClub({
      guid: "hampton",
      name: "Hampton and Richmond Borough FC",
      wikiUrl: null,
    });
    const result = match(
      "https://en.wikipedia.org/wiki/Hampton_%26_Richmond_Borough_F.C.",
      "Hampton & Richmond Borough",
      "National League South",
      [club],
    );
    expect(result?.guid).toBe("hampton");
  });

  it("falls back to a folded name match when NLS drops the apostrophe entirely", () => {
    const club = nlsClub({
      guid: "kings-lynn",
      name: "Kings Lynn Town FC",
      wikiUrl: null,
    });
    const result = match(
      "https://en.wikipedia.org/wiki/King's_Lynn_Town_F.C.",
      "King's Lynn Town",
      "National League North",
      [club],
    );
    expect(result?.guid).toBe("kings-lynn");
  });

  it("still reports no match for a club genuinely absent from NLS", () => {
    const result = match(
      "https://en.wikipedia.org/wiki/Nonexistent_%26_Town_F.C.",
      "Nonexistent & Town",
      "National League South",
      [nlsClub({ guid: "unrelated", name: "Unrelated Town FC", wikiUrl: null })],
    );
    expect(result).toBeUndefined();
  });

  it("prefers an exact name match over a folded match when both exist", () => {
    const exact = nlsClub({
      guid: "exact",
      name: "Dagenham & Redbridge",
      wikiUrl: null,
      assignedLeague: "National League South",
      assignedStep: 2,
    });
    const foldsToSameKey = nlsClub({
      guid: "folded",
      name: "Dagenham and Redbridge",
      wikiUrl: null,
      assignedLeague: "National League South",
      assignedStep: 2,
    });
    const result = match(
      "https://en.wikipedia.org/wiki/Dagenham_&_Redbridge_F.C.",
      "Dagenham & Redbridge",
      "National League South",
      [exact, foldsToSameKey],
    );
    expect(result?.guid).toBe("exact");
  });

  it("folds straight and curly apostrophes consistently in the folded-name fallback", () => {
    const club = nlsClub({
      guid: "bishops-curly",
      name: "Bishop’s Stortford",
      wikiUrl: null,
    });
    const result = match(
      "https://en.wikipedia.org/wiki/Bishop's_Stortford_F.C.",
      "Bishop's Stortford",
      "National League",
      [club],
    );
    expect(result?.guid).toBe("bishops-curly");
  });
});
