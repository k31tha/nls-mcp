import { describe, it, expect, vi, afterEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

vi.mock("dotenv/config", () => ({}));

// Importing http.ts runs its bootstrap; stub the Express app so no port is bound.
const mockApp = {
  post: vi.fn().mockReturnThis(),
  get: vi.fn().mockReturnThis(),
  delete: vi.fn().mockReturnThis(),
  listen: vi.fn().mockReturnThis(),
};

vi.mock("@modelcontextprotocol/sdk/server/express.js", () => ({
  createMcpExpressApp: vi.fn(() => mockApp),
}));

async function listToolNames(): Promise<string[]> {
  const { createNlsServer } = await import("./http.js");
  const server = createNlsServer();

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: "test-client", version: "1.0.0" });
  await client.connect(clientTransport);

  const { tools } = await client.listTools();
  await client.close();
  return tools.map((t) => t.name);
}

describe("createNlsServer", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("registers the league scraper tools alongside the NLS tools", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});

    const names = await listToolNames();

    expect(names).toEqual(expect.arrayContaining(["scrape_league_clubs", "get_national_league_clubs"]));
    expect(names).toEqual(expect.arrayContaining(["club_list", "search_pyramids"]));
  });
});
