import { describe, it, expect } from "vitest";
import { nationalLeagueClub } from "./league-scraper-tools.js";

describe("nationalLeagueClub", () => {
  it("strips the crest suffix from the image alt text to get the club name", () => {
    expect(nationalLeagueClub("https://afcfylde.co.uk", "AFC Fylde crest")).toEqual({
      name: "AFC Fylde",
      url: "https://afcfylde.co.uk",
    });
  });

  it("leaves an alt text without the suffix unchanged", () => {
    expect(nationalLeagueClub("https://altrinchamfc.com", "Altrincham")?.name).toBe("Altrincham");
  });

  it("drops a card with no alt text", () => {
    expect(nationalLeagueClub("https://example.com", null)).toBeNull();
    expect(nationalLeagueClub("https://example.com", " crest")).toBeNull();
  });

  it("drops a card whose link is missing or not absolute", () => {
    expect(nationalLeagueClub(null, "AFC Fylde crest")).toBeNull();
    expect(nationalLeagueClub("/clubs/afc-fylde", "AFC Fylde crest")).toBeNull();
  });
});
