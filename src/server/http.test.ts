import { describe, it, expect, vi, afterEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";

vi.mock("dotenv/config", () => ({}));

// http.ts refuses to start without a token; importing it runs that check.
const TOKEN = "test-token";
process.env.MCP_HTTP_TOKEN = TOKEN;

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
    // This is the first test to import http.js, which pulls in every tool module (SDK, zod, playwright).
    // That cold import takes ~3s alone and over 5s when the whole suite runs in parallel.
  }, 30_000);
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

  it("guards every /mcp/nls method with the bearer token check", async () => {
    await bootstrap();

    for (const method of [mockApp.post, mockApp.get, mockApp.delete]) {
      const [path, guard] = method.mock.calls[0];
      expect(path).toBe("/mcp/nls");
      const res = mockRes();
      const next = vi.fn();
      guard({ headers: {} }, res, next);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(next).not.toHaveBeenCalled();
    }
  });

  it("exits without listening when MCP_HTTP_TOKEN is not set", async () => {
    delete process.env.MCP_HTTP_TOKEN;
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((): never => {
      throw new Error("process.exit called");
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(bootstrap()).rejects.toThrow("process.exit called");
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("MCP_HTTP_TOKEN"));
      expect(mockApp.listen).not.toHaveBeenCalled();
    } finally {
      process.env.MCP_HTTP_TOKEN = TOKEN;
      exitSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it("uses MCP_HTTP_HOST for both the app and the listener when set", async () => {
    await bootstrap("0.0.0.0");

    expect(createMcpExpressApp).toHaveBeenCalledWith({ host: "0.0.0.0" });
    expect(mockApp.listen).toHaveBeenCalledWith(3000, "0.0.0.0", expect.any(Function));
  });
});

function mockRes() {
  const res = { status: vi.fn(), set: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  res.set.mockReturnValue(res);
  return res;
}

describe("bearerAuth", () => {
  async function check(authorization: string | undefined) {
    const { bearerAuth } = await import("./http.js");
    const res = mockRes();
    const next = vi.fn();
    bearerAuth(TOKEN)(
      { method: "POST", path: "/mcp/nls", headers: authorization === undefined ? {} : { authorization } } as never,
      res as never,
      next,
    );
    return { res, next };
  }

  it("passes a request with the right bearer token through", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { res, next } = await check(`Bearer ${TOKEN}`);

    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it.each([
    ["no Authorization header", undefined],
    ["a wrong token", "Bearer wrong-token"],
    ["a token of a different length", "Bearer x"],
    ["the token without the Bearer scheme", TOKEN],
  ])("rejects %s with 401 and a JSON-RPC error", async (_case, authorization) => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { res, next } = await check(authorization);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.set).toHaveBeenCalledWith("WWW-Authenticate", "Bearer");
    expect(res.json).toHaveBeenCalledWith({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" }, id: null });
  });
});

describe("bearerAuth debug logging", () => {
  let savedDebug: string | undefined;

  afterEach(() => {
    if (savedDebug === undefined) delete process.env.DEBUG;
    else process.env.DEBUG = savedDebug;
    vi.restoreAllMocks();
  });

  async function logFor(authorization: string | undefined, debug: string | undefined): Promise<string[]> {
    savedDebug = process.env.DEBUG;
    if (debug === undefined) delete process.env.DEBUG;
    else process.env.DEBUG = debug;
    vi.spyOn(console, "log").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { bearerAuth } = await import("./http.js");

    bearerAuth(TOKEN)(
      { method: "POST", path: "/mcp/nls", headers: authorization === undefined ? {} : { authorization } } as never,
      mockRes() as never,
      vi.fn(),
    );
    return errorSpy.mock.calls.map((call) => call.join(" "));
  }

  it.each([
    ["the right token", `Bearer ${TOKEN}`, "[bearerAuth] POST /mcp/nls: accepted"],
    ["no Authorization header", undefined, "[bearerAuth] POST /mcp/nls: rejected — no Authorization header"],
    ["a non-Bearer header", "Basic abc", "[bearerAuth] POST /mcp/nls: rejected — not a Bearer token"],
    ["a wrong token", "Bearer wrong-token", "[bearerAuth] POST /mcp/nls: rejected — token mismatch (11 chars)"],
  ])("with DEBUG=1, logs %s", async (_case, authorization, expected) => {
    expect(await logFor(authorization, "1")).toEqual([expected]);
  });

  it("never logs the token value", async () => {
    const accepted = await logFor(`Bearer ${TOKEN}`, "true");
    vi.restoreAllMocks();
    const rejected = await logFor("Bearer wrong-token", "true");
    const lines = [...accepted, ...rejected];

    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).not.toContain(TOKEN);
      expect(line).not.toContain("wrong-token");
    }
  });

  it("logs nothing when DEBUG is off", async () => {
    expect(await logFor("Bearer wrong-token", undefined)).toEqual([]);
  });
});
