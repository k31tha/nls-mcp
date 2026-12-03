import { describe, it, expect } from "vitest";
import { NLS_API, clubDetailByGuidUrl } from "./config.js";

describe("clubDetailByGuidUrl", () => {
  it("builds the v2 ClubFullDetailByGuid URL for a normal GUID unchanged", () => {
    const guid = "efdb5b94-dc7b-4287-9eb5-8eb402404912";
    expect(clubDetailByGuidUrl(guid)).toBe(`${NLS_API.v2}/ClubApi/ClubFullDetailByGuid/${guid}`);
  });

  it("URI-encodes the GUID as a single path segment", () => {
    expect(clubDetailByGuidUrl("abc/def?x=1#y")).toBe(
      `${NLS_API.v2}/ClubApi/ClubFullDetailByGuid/abc%2Fdef%3Fx%3D1%23y`,
    );
  });
});
