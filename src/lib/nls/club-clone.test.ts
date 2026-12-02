import { describe, it, expect, vi, beforeEach } from "vitest";
import { cloneClub } from "./club-clone.js";
import { HttpError } from "../generic/fetch-json.js";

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
});
