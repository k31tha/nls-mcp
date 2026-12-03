import type { z } from "zod";
import { fetchJson } from "../generic/fetch-json.js";
import { NLS_API } from "./config.js";
import { ClubSearchResultsSchema } from "./schemas.js";

export type ClubSearchClub = z.infer<typeof ClubSearchResultsSchema>[number]["Clubs"][number];

/** Searches NLS for `name` and returns the club whose name matches exactly (case-insensitive), if any. */
export async function findClubByName(name: string): Promise<ClubSearchClub | undefined> {
  const groups = await fetchJson(
    `${NLS_API.v1}/ClubApi/ClubSearch/${encodeURIComponent(name)}`,
    undefined,
    ClubSearchResultsSchema,
  );
  const target = name.toLowerCase();
  return groups.flatMap((g) => g.Clubs).find((c) => c.ClubName.toLowerCase() === target);
}
