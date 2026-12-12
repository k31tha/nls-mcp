import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { readFileSync } from "node:fs";
import { registerNlsTools } from "./nls-tools.js";

/** Trimmed real responses captured from the live NLS API (see __fixtures__). */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), "utf8"));
}

async function buildClient(): Promise<Client> {
  const server = new McpServer({ name: "test-nls", version: "1.0.0" });
  registerNlsTools(server);

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: "test-client", version: "1.0.0" });
  await client.connect(clientTransport);
  return client;
}

describe("club_detail", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns raw JSON on a successful API response", async () => {
    const fakeClub = fixture("club_detail");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => fakeClub,
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "club_detail", arguments: { urlFriendlyName: "test-fc" } });

    expect(result.isError).toBeFalsy();
    expect(result.content as unknown[]).toEqual([{ type: "text", text: JSON.stringify(fakeClub) }]);
  });

  it("returns isError with status code on non-OK HTTP response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        statusText: "Not Found",
        text: async () => "",
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "club_detail", arguments: { urlFriendlyName: "unknown-club" } });

    expect(result.isError).toBe(true);
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(text).toContain("404");
  });

  it("returns isError on fetch network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("network timeout")),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "club_detail", arguments: { urlFriendlyName: "test-fc" } });

    expect(result.isError).toBe(true);
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(text).toContain("network timeout");
  });
});

describe("get_pyramid", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns raw JSON on a successful API response", async () => {
    const fakePyramid = [{ pyramidId: 1, leagueName: "Northern Premier League", leagueUrl: "northern-premier-league", pyramidStep: 4, pyramidStepInactive: false, wikipedia: "Northern Premier League", wikiPageSection: "", websiteClubsPage: null, clubs: [] }];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => fakePyramid,
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "get_pyramid", arguments: {} });

    expect(result.isError).toBeFalsy();
    expect(result.content as unknown[]).toEqual([{ type: "text", text: JSON.stringify(fakePyramid) }]);
  });

  it("returns isError with status code on non-OK HTTP response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        text: async () => "",
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "get_pyramid", arguments: {} });

    expect(result.isError).toBe(true);
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(text).toContain("500");
  });

  it("returns isError on fetch network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("network timeout")),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "get_pyramid", arguments: {} });

    expect(result.isError).toBe(true);
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(text).toContain("network timeout");
  });
});

describe("get_wiki_page", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns raw JSON on a successful API response", async () => {
    const fakePage = fixture("get_wiki_page");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => fakePage,
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "get_wiki_page", arguments: { name: "test-fc" } });

    expect(result.isError).toBeFalsy();
    expect(result.content as unknown[]).toEqual([{ type: "text", text: JSON.stringify(fakePage) }]);
  });

  it("returns isError with status code on non-OK HTTP response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        statusText: "Not Found",
        text: async () => "",
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "get_wiki_page", arguments: { name: "unknown" } });

    expect(result.isError).toBe(true);
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(text).toContain("404");
  });

  it("returns isError on fetch network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("network timeout")),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "get_wiki_page", arguments: { name: "test-fc" } });

    expect(result.isError).toBe(true);
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(text).toContain("network timeout");
  });
});

describe("club_search", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns raw JSON on a successful API response", async () => {
    const fakeResults = fixture("club_search");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => fakeResults,
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "club_search", arguments: { term: "test" } });

    expect(result.isError).toBeFalsy();
    expect(result.content as unknown[]).toEqual([{ type: "text", text: JSON.stringify(fakeResults) }]);
  });

  it("returns isError with status code on non-OK HTTP response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        text: async () => "",
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "club_search", arguments: { term: "test" } });

    expect(result.isError).toBe(true);
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(text).toContain("500");
  });

  it("returns isError on fetch network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("network timeout")),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "club_search", arguments: { term: "test" } });

    expect(result.isError).toBe(true);
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(text).toContain("network timeout");
  });
});

describe("get_reference_data", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns raw JSON on a successful API response", async () => {
    // No fixture: the live endpoint answers 204 No Content, so this shape is synthetic.
    const fakeData = [{ id: 1, name: "Some Reference" }];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => fakeData,
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "get_reference_data", arguments: {} });

    expect(result.isError).toBeFalsy();
    expect(result.content as unknown[]).toEqual([{ type: "text", text: JSON.stringify(fakeData) }]);
  });

  it("returns isError with status code on non-OK HTTP response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        text: async () => "",
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "get_reference_data", arguments: {} });

    expect(result.isError).toBe(true);
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(text).toContain("500");
  });

  it("returns isError on fetch network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("network timeout")),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "get_reference_data", arguments: {} });

    expect(result.isError).toBe(true);
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(text).toContain("network timeout");
  });
});

describe("get_reference_data — 204 No Content", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  // What the live endpoint returns today: 204 with an empty body.
  it("reports that the API returned no reference data, without an error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
          ok: true,
          status: 204,
          statusText: "No Content",
          json: async () => {
            throw new SyntaxError("Unexpected end of JSON input");
          },
        }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "get_reference_data", arguments: {} });

    expect(result.isError).toBeFalsy();
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(JSON.parse(text)).toEqual({ referenceData: null, note: "The NLS API returned 204 No Content: no reference data is available." });
  });
});

describe("search_pyramids", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns raw JSON on a successful API response", async () => {
    const fakeData = [{ pyramidId: 1, leagueName: "Northern Premier League", leagueUrl: "northern-premier-league", pyramidStep: 4, pyramidStepInactive: false, wikipedia: "Northern Premier League", wikiPageSection: "", websiteClubsPage: null, clubs: [] }];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => fakeData,
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "search_pyramids", arguments: {} });

    expect(result.isError).toBeFalsy();
    expect(result.content as unknown[]).toEqual([{ type: "text", text: JSON.stringify(fakeData) }]);
  });

  it("returns isError with status code on non-OK HTTP response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        text: async () => "",
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "search_pyramids", arguments: {} });

    expect(result.isError).toBe(true);
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(text).toContain("500");
  });

  it("returns isError on fetch network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("network timeout")),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "search_pyramids", arguments: {} });

    expect(result.isError).toBe(true);
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(text).toContain("network timeout");
  });

  it("builds the correct query string from provided params", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [],
    });
    vi.stubGlobal("fetch", fetchMock);

    const client = await buildClient();
    await client.callTool({
      name: "search_pyramids",
      arguments: { pyramidStep: 4, leagueName: "Northern Premier League" },
    });

    const calledUrl: string = fetchMock.mock.calls[0][0];
    expect(calledUrl).toContain("pyramidStep=4");
    expect(calledUrl).toContain("leagueName=Northern+Premier+League");
  });
});

describe("club_detail_by_guid", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns raw JSON on a successful API response", async () => {
    const fakeClub = fixture("club_detail_by_guid");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => fakeClub,
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "club_detail_by_guid", arguments: { guid: "abc-123" } });

    expect(result.isError).toBeFalsy();
    expect(result.content as unknown[]).toEqual([{ type: "text", text: JSON.stringify(fakeClub) }]);
  });

  it("returns isError with status code on non-OK HTTP response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        statusText: "Not Found",
        text: async () => "",
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "club_detail_by_guid", arguments: { guid: "abc-123" } });

    expect(result.isError).toBe(true);
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(text).toContain("404");
  });

  it("returns isError on fetch network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("network timeout")),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "club_detail_by_guid", arguments: { guid: "abc-123" } });

    expect(result.isError).toBe(true);
    const text = ((result.content as Array<{ type: string; text: string }>)[0]).text;
    expect(text).toContain("network timeout");
  });
});

describe("path segment encoding", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const raw = "fc halifax/town?x=1#top";
  const encoded = "fc%20halifax%2Ftown%3Fx%3D1%23top";

  it.each([
    ["get_wiki_page", { name: raw }, `/WikiPageApi/WikiPages/${encoded}`],
    ["club_detail", { urlFriendlyName: raw }, `/ClubApi/ClubFullDetail/${encoded}`],
    ["club_detail_by_guid", { guid: raw }, `/ClubApi/ClubFullDetailByGuid/${encoded}`],
  ])("%s URI-encodes its input as a single path segment", async (tool, args, expectedPath) => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);

    const client = await buildClient();
    await client.callTool({ name: tool, arguments: args });

    const url = fetchMock.mock.calls[0][0] as string;
    expect(url.endsWith(expectedPath)).toBe(true);
  });
});

describe("response validation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  function without(obj: Record<string, unknown>, key: string): Record<string, unknown> {
    const copy = { ...obj };
    delete copy[key];
    return copy;
  }

  function searchMissingClubId(): unknown {
    const groups = structuredClone(fixture("club_search")) as Array<{ Clubs: Array<Record<string, unknown>> }>;
    delete groups[0].Clubs[0].ClubID;
    return groups;
  }

  async function callWith(tool: string, args: Record<string, unknown>, body: unknown) {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => body }));
    const client = await buildClient();
    const result = await client.callTool({ name: tool, arguments: args });
    return { isError: result.isError, text: (result.content as Array<{ text: string }>)[0].text };
  }

  it.each<[string, Record<string, unknown>, () => unknown]>([
    ["get_wiki_page", { name: "FC_Halifax_Town" }, () => without(fixture("get_wiki_page") as Record<string, unknown>, "WikiPageName")],
    ["get_reference_data", {}, () => "<html>Server Error</html>"],
    ["club_search", { term: "Halifax" }, searchMissingClubId],
    // The flat club array that club-clone.ts expects is not what ClubSearch returns.
    ["club_search", { term: "Halifax" }, () => [{ ClubID: 2113, ClubGuid: "x", ClubName: "FC Halifax Town" }]],
    ["club_detail", { urlFriendlyName: "fc-halifax-town" }, () => without(fixture("club_detail") as Record<string, unknown>, "ClubGuid")],
    ["club_detail_by_guid", { guid: "00a164df-79d3-4203-b4cf-2ba76a472a12" }, () => without(fixture("club_detail_by_guid") as Record<string, unknown>, "ClubName")],
  ])("%s rejects a response of the wrong shape", async (tool, args, body) => {
    const { isError, text } = await callWith(tool, args, body());

    expect(isError).toBe(true);
    expect(text).toContain("failed validation");
  });

  it.each<[string, Record<string, unknown>, () => unknown]>([
    ["get_wiki_page", { name: "FC_Halifax_Town" }, () => ({ Unexpected: 1, ...(fixture("get_wiki_page") as object) })],
    ["get_reference_data", {}, () => ({ Unexpected: 1, Lookups: [{ id: 1 }] })],
    ["club_search", { term: "Halifax" }, () => {
      const groups = structuredClone(fixture("club_search")) as Array<{ Clubs: Array<Record<string, unknown>> }>;
      groups[0].Clubs[0] = { Unexpected: 1, ...groups[0].Clubs[0] };
      return groups;
    }],
    ["club_detail", { urlFriendlyName: "fc-halifax-town" }, () => ({ Unexpected: 1, ...(fixture("club_detail") as object) })],
    ["club_detail_by_guid", { guid: "00a164df-79d3-4203-b4cf-2ba76a472a12" }, () => ({ Unexpected: 1, ...(fixture("club_detail_by_guid") as object) })],
  ])("%s returns unknown fields unchanged, in the API's key order", async (tool, args, body) => {
    const response = body();
    const { isError, text } = await callWith(tool, args, response);

    expect(isError).toBeFalsy();
    expect(text).toBe(JSON.stringify(response));
  });
});

describe("get_wikipedia_summary", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the summary for a ClubWikiLink", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ title: "Woking F.C.", extract: "Woking Football Club is a club." }),
      }),
    );

    const client = await buildClient();
    const result = await client.callTool({
      name: "get_wikipedia_summary",
      arguments: { page: "https://en.wikipedia.org/wiki/Woking_F.C." },
    });

    expect(result.isError).toBeFalsy();
    expect(JSON.parse((result.content as { text: string }[])[0].text)).toEqual({
      title: "Woking F.C.",
      extract: "Woking Football Club is a club.",
      url: "https://en.wikipedia.org/wiki/Woking_F.C.",
    });
  });

  it("returns isError when the article does not exist", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 404, statusText: "Not Found" }),
    );

    const client = await buildClient();
    const result = await client.callTool({ name: "get_wikipedia_summary", arguments: { page: "No such article" } });

    expect(result.isError).toBe(true);
    expect((result.content as { text: string }[])[0].text).toContain("404");
  });
});
