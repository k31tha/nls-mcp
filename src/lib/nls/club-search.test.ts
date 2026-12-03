import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { findClubByName } from "./club-search.js";

/** Real ClubSearch/Halifax response: clubs grouped by initial. */
const searchFixture = JSON.parse(
  readFileSync(new URL("../../server/tools/__fixtures__/club_search.json", import.meta.url), "utf8"),
);

function stubSearch(body: unknown) {
  const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => body });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("findClubByName", () => {
  it("finds a club inside the grouped search results", async () => {
    stubSearch(searchFixture);

    const club = await findClubByName("FC Halifax Town");

    expect(club).toMatchObject({ ClubID: 2113, ClubGuid: "00a164df-79d3-4203-b4cf-2ba76a472a12" });
  });

  it("matches the name case-insensitively", async () => {
    stubSearch(searchFixture);

    expect((await findClubByName("fc halifax town"))?.ClubID).toBe(2113);
  });

  it("returns undefined when no club has exactly that name", async () => {
    stubSearch(searchFixture);

    expect(await findClubByName("FC Halifax")).toBeUndefined();
  });

  it("returns undefined for an empty result", async () => {
    stubSearch([]);

    expect(await findClubByName("Nobody FC")).toBeUndefined();
  });

  it("URI-encodes the name as a single path segment", async () => {
    const fetchSpy = stubSearch([]);

    await findClubByName("A/B FC?x=1");

    expect((fetchSpy.mock.calls[0][0] as string).endsWith("/ClubApi/ClubSearch/A%2FB%20FC%3Fx%3D1")).toBe(true);
  });
});
