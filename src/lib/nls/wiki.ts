import type { z } from "zod";
import { fetchJson, HttpError } from "../generic/fetch-json.js";
import { fetchWikipediaHtml } from "./wikipedia.js";
import { NLS_API } from "./config.js";
import { WikiPageSchema } from "./schemas.js";

const NLS_WIKI_BASE = `${NLS_API.v3}/WikiPageApi/WikiPages`;
// The name goes in the query string: ASP.NET rejects `&`, `:`, `%`, `<`, `>` and `*` in a URL path
// (400 "potentially dangerous Request.Path"), and Wikipedia titles such as Dagenham_&_Redbridge_F.C. contain them.
const NLS_WIKI_BY_NAME = `${NLS_API.v2}/WikiPageApi/WikiPage`;

export type WikiPage = z.infer<typeof WikiPageSchema>;

export async function getWikiPage(name: string): Promise<WikiPage | null> {
  try {
    return await fetchJson(`${NLS_WIKI_BY_NAME}?name=${encodeURIComponent(name)}`, undefined, WikiPageSchema);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}

export async function createWikiPage(name: string, content: string): Promise<WikiPage> {
  return fetchJson(NLS_WIKI_BASE, { method: "POST", body: { WikiPageName: name, WikiContentBase64: Buffer.from(content).toString("base64") } }, WikiPageSchema);
}

/** Updates by numeric id, so the page name never appears in the URL path. */
export async function updateWikiPageById(id: number, name: string, content: string): Promise<WikiPage> {
  return fetchJson(`${NLS_WIKI_BASE}/ById/${id}`, { method: "POST", body: { WikiPageName: name, WikiContentBase64: Buffer.from(content).toString("base64") } }, WikiPageSchema);
}

/** Updates an existing page by name: looks up its id, then updates by id. */
export async function updateWikiPage(name: string, content: string): Promise<WikiPage> {
  const existing = await getWikiPage(name);
  if (!existing) throw new Error(`Wiki page "${name}" does not exist`);
  return updateWikiPageById(existing.WikiPageID, name, content);
}

export async function getOrCreateWikiPage(
  name: string,
  wikipediaName: string,
  options?: { refresh?: boolean },
): Promise<WikiPage> {
  const existing = await getWikiPage(name);

  if (existing && !options?.refresh) return existing;

  const content = await fetchWikipediaHtml(wikipediaName);

  return existing ? updateWikiPageById(existing.WikiPageID, name, content) : createWikiPage(name, content);
}
