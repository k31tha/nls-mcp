import { describe, it, expect, vi } from "vitest";

// Importing nls.ts starts the stdio server; stub the transport and tools so nothing runs.
const loaded = vi.hoisted(() => ({ dotenv: false }));
vi.mock("dotenv/config", () => {
  loaded.dotenv = true;
  return {};
});
vi.mock("@modelcontextprotocol/sdk/server/stdio.js", () => ({
  StdioServerTransport: vi.fn(function () {
    return {};
  }),
}));
vi.mock("@modelcontextprotocol/sdk/server/mcp.js", () => ({
  McpServer: vi.fn(function () {
    return { connect: vi.fn().mockResolvedValue(undefined) };
  }),
}));
vi.mock("./tools/nls-tools.js", () => ({ registerNlsTools: vi.fn() }));
vi.mock("./tools/league-scraper-tools.js", () => ({ registerLeagueScraperTools: vi.fn() }));
vi.spyOn(console, "error").mockImplementation(() => {});

describe("nls stdio server", () => {
  it("loads .env, so it honours NLS_API_BASE_URL and friends when run standalone", async () => {
    await import("./nls.js");

    expect(loaded.dotenv).toBe(true);
  });
});
