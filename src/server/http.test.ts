import { describe, it, expect, vi, afterEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";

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

describe("http server bootstrap", () => {
  let savedHost: string | undefined;

  afterEach(() => {
    if (savedHost === undefined) delete process.env.MCP_HTTP_HOST;
    else process.env.MCP_HTTP_HOST = savedHost;
    vi.resetModules();
    vi.clearAllMocks();
  });

  async function bootstrap(host?: string) {
    savedHost = process.env.MCP_HTTP_HOST;
    if (host === undefined) delete process.env.MCP_HTTP_HOST;
    else process.env.MCP_HTTP_HOST = host;
    vi.resetModules();
    vi.spyOn(console, "log").mockImplementation(() => {});
    await import("./http.js");
  }

  it("listens on 127.0.0.1 by default, matching the app's DNS rebinding protection", async () => {
    await bootstrap();

    expect(createMcpExpressApp).toHaveBeenCalledWith({ host: "127.0.0.1" });
    expect(mockApp.listen).toHaveBeenCalledWith(3000, "127.0.0.1", expect.any(Function));
  });

  it("uses MCP_HTTP_HOST for both the app and the listener when set", async () => {
    await bootstrap("0.0.0.0");

    expect(createMcpExpressApp).toHaveBeenCalledWith({ host: "0.0.0.0" });
    expect(mockApp.listen).toHaveBeenCalledWith(3000, "0.0.0.0", expect.any(Function));
  });
});
