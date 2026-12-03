const NLS_ROOT = process.env.NLS_API_BASE_URL ?? "https://nonleaguesocial.co.uk";

export const NLS_API = {
  v1: `${NLS_ROOT}/api`,
  v2: `${NLS_ROOT}/api/v2`,
  v3: `${NLS_ROOT}/api/v3`,
};

/** v2 club detail URL for a club GUID, with the GUID URI-encoded as one path segment. */
export function clubDetailByGuidUrl(guid: string): string {
  return `${NLS_API.v2}/ClubApi/ClubFullDetailByGuid/${encodeURIComponent(guid)}`;
}
