import { describe, it, expect, vi, beforeEach } from "vitest";
import { cloneClub } from "./club-clone.js";
import { HttpError } from "../generic/fetch-json.js";
import { readFileSync } from "node:fs";

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(`../../server/tools/__fixtures__/${name}.json`, import.meta.url), "utf8"));
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("cloneClub", () => {
  it("URI-encodes the source club GUID as a single path segment", async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      statusText: "Not Found",
      json: async () => null,
      text: async () => "",
    });
    vi.stubGlobal("fetch", fetchSpy);

    await expect(cloneClub("abc/def?x=1#y", "Test FC Reserves")).rejects.toThrow(HttpError);

    const [getUrl] = fetchSpy.mock.calls[0] as [string];
    expect(getUrl.endsWith("/ClubApi/ClubFullDetailByGuid/abc%2Fdef%3Fx%3D1%23y")).toBe(true);
  });

  it("reuses an existing club found in the grouped search results instead of adding a new one", async () => {
    const detail = fixture("club_detail");
    const fetchSpy = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") throw new Error(`unexpected write: ${url}`);
      if (url.includes("/ClubApi/ClubSearch/")) return { ok: true, json: async () => fixture("club_search") };
      return { ok: true, json: async () => detail };
    });
    vi.stubGlobal("fetch", fetchSpy);
    vi.spyOn(console, "log").mockImplementation(() => {});

    const result = await cloneClub(detail.ClubGuid as string, "FC Halifax Town");

    expect(result).toEqual({
      success: true,
      newClubId: 2113,
      newClubGuid: "00a164df-79d3-4203-b4cf-2ba76a472a12",
      alreadyExisted: true,
    });
  });
});
