import { describe, it, expect, vi, afterEach } from "vitest";

const transportSpy = vi.fn();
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
