import { describe, it, expect, vi, beforeEach } from "vitest";
import { setClubInactive } from "./club-status.js";
import { HttpError } from "../generic/fetch-json.js";

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("setClubInactive", () => {
  it("URI-encodes the club GUID as a single path segment", async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      statusText: "Not Found",
      json: async () => null,
      text: async () => "",
    });
    vi.stubGlobal("fetch", fetchSpy);

    await expect(setClubInactive("abc/def?x=1#y")).rejects.toThrow(HttpError);

    const [getUrl] = fetchSpy.mock.calls[0] as [string];
    expect(getUrl.endsWith("/ClubApi/ClubFullDetailByGuid/abc%2Fdef%3Fx%3D1%23y")).toBe(true);
  });
});
