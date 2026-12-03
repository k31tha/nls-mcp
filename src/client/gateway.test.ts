import { describe, it, expect, vi, afterEach } from "vitest";

const transportSpy = vi.fn();
const stdioSpy = vi.fn();
vi.mock("@modelcontextprotocol/sdk/client/stdio.js", () => ({
  StdioClientTransport: vi.fn(function (params: unknown) {
    stdioSpy(params);
    return {};
  }),
}));
vi.mock("@modelcontextprotocol/sdk/client/streamableHttp.js", () => ({
  StreamableHTTPClientTransport: vi.fn(function (url: URL, opts?: unknown) {
    transportSpy(url, opts);
    return {};
  }),
}));
vi.mock("@modelcontextprotocol/sdk/client/index.js", () => ({
  Client: vi.fn(function () {
    return { connect: vi.fn(), listTools: vi.fn().mockResolvedValue({ tools: [] }), close: vi.fn() };
  }),
}));

const { MultiServerGateway, mcpHttpAuthHeaders } = await import("./gateway.js");

describe("mcpHttpAuthHeaders", () => {
  it("builds a bearer Authorization header from the token", () => {
    expect(mcpHttpAuthHeaders("abc")).toEqual({ Authorization: "Bearer abc" });
  });

  it("returns undefined when there is no token", () => {
    expect(mcpHttpAuthHeaders(undefined)).toBeUndefined();
    expect(mcpHttpAuthHeaders("")).toBeUndefined();
  });
});

describe("MultiServerGateway.addServer", () => {
  it("passes the configured env to the stdio transport", async () => {
    const gateway = new MultiServerGateway();

    await gateway.addServer({ name: "nls", command: "node", args: ["nls.js"], env: { NLS_API_BASE_URL: "http://x" } });

    expect(stdioSpy).toHaveBeenCalledWith({ command: "node", args: ["nls.js"], env: { NLS_API_BASE_URL: "http://x" } });
  });
});

describe("MultiServerGateway.addHttpServer", () => {
  afterEach(() => {
    transportSpy.mockClear();
  });

  it("sends the configured headers on every request", async () => {
    const gateway = new MultiServerGateway();

    await gateway.addHttpServer({ name: "nls", url: "http://localhost:3000/mcp/nls", headers: { Authorization: "Bearer abc" } });

    expect(transportSpy).toHaveBeenCalledWith(new URL("http://localhost:3000/mcp/nls"), {
      requestInit: { headers: { Authorization: "Bearer abc" } },
    });
  });
});
