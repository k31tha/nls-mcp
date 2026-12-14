import { describe, expect, it } from "vitest";
import { defaultSeason, normaliseSeasonTitle, previousSeasonVariants, seasonVariants } from "./season.js";

describe("defaultSeason", () => {
  it("rolls over on 1 July UTC", () => {
    expect(defaultSeason(new Date("2026-06-30T23:59:59Z"))).toBe("2025-26");
    expect(defaultSeason(new Date("2026-07-01T00:00:00Z"))).toBe("2026-27");
  });
  it("handles the calendar year boundary", () => {
    expect(defaultSeason(new Date("2026-12-31T12:00:00Z"))).toBe("2026-27");
    expect(defaultSeason(new Date("2027-01-01T00:00:00Z"))).toBe("2026-27");
  });
  it("gives 2026-27 on 2026-12-14", () => {
    expect(defaultSeason(new Date("2026-12-14T00:00:00Z"))).toBe("2026-27");
  });
  it("pads the century rollover", () => {
    expect(defaultSeason(new Date("2099-08-01T00:00:00Z"))).toBe("2099-00");
  });
});

describe("seasonVariants", () => {
  it("returns hyphen and en-dash forms from either input", () => {
    expect(seasonVariants("2026-27")).toEqual(["2026-27", "2026–27"]);
    expect(seasonVariants("2026–27")).toEqual(["2026-27", "2026–27"]);
  });
});

describe("previousSeasonVariants", () => {
  it("returns the previous season in both spellings", () => {
    expect(previousSeasonVariants("2026-27")).toEqual(["2025-26", "2025–26"]);
  });
});

describe("normaliseSeasonTitle", () => {
  it("maps hyphen and en-dash titles to one name", () => {
    expect(normaliseSeasonTitle("2024-25_Hellenic_Football_League")).toBe("2024–25_Hellenic_Football_League");
    expect(normaliseSeasonTitle("2024–25_Hellenic_Football_League")).toBe("2024–25_Hellenic_Football_League");
  });
  it("converts spaces to underscores", () => {
    expect(normaliseSeasonTitle("2024-25 National League")).toBe("2024–25_National_League");
  });
  it("leaves hyphens elsewhere in the title alone", () => {
    expect(normaliseSeasonTitle("Stoke-on-Trent_League")).toBe("Stoke-on-Trent_League");
  });
});
