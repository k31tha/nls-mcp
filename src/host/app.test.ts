import { describe, it, expect, vi } from "vitest";

// Importing app.ts runs main(); stub everything it touches so no server is spawned.
const addServer = vi.hoisted(() => vi.fn().mockResolvedValue([]));
vi.mock("dotenv/config", () => ({}));
vi.mock("../client/gateway.js", () => ({
  mcpHttpAuthHeaders: vi.fn(),
  MultiServerGateway: vi.fn(function () {
    return { addServer, addHttpServer: vi.fn(), close: vi.fn() };
  }),
}));
vi.mock("../agent/agent.js", () => ({
  Agent: vi.fn(function () {
    return {
      initialize: vi.fn(),
      availableTools: [],
      usesLLM: false,
      processMessage: vi.fn().mockResolvedValue({ thinking: "", toolCalls: [], answer: "" }),
    };
  }),
}));
vi.spyOn(console, "log").mockImplementation(() => {});

process.env.NLS_API_BASE_URL = "http://nls.test";
const { serverPath, stdioServerEnv } = await import("./app.js");

describe("serverPath", () => {
  it("launches TypeScript sources through pnpm exec tsx, not npx", () => {
    expect(serverPath("nls", true)).toEqual({ command: "pnpm", args: ["exec", "tsx", "src/server/nls.ts"] });
  });

  it("launches compiled builds with node", () => {
    expect(serverPath("nls", false)).toEqual({ command: "node", args: ["build/server/nls.js"] });
  });
});

describe("stdioServerEnv", () => {
  it("passes the NLS server's config variables that are set", () => {
    const env = stdioServerEnv({
      NLS_API_BASE_URL: "http://nls.test",
      WIKIPEDIA_API_URL: "http://wiki.test/api",
      WIKIPEDIA_WIKI_URL: "http://wiki.test/wiki",
      DEBUG: "1",
    });

    expect(env).toEqual({
      NLS_API_BASE_URL: "http://nls.test",
      WIKIPEDIA_API_URL: "http://wiki.test/api",
      WIKIPEDIA_WIKI_URL: "http://wiki.test/wiki",
      DEBUG: "1",
    });
  });

  it("leaves out unset variables and anything the server does not need, such as secrets", () => {
    expect(stdioServerEnv({ ANTHROPIC_API_KEY: "sk-secret", MCP_HTTP_TOKEN: "t", API_PORT: "3001", DEBUG: undefined })).toEqual({});
  });
});

describe("main", () => {
  it("starts the stdio server with the Host's NLS config, not just the SDK's default environment", () => {
    expect(addServer).toHaveBeenCalledWith(expect.objectContaining({ name: "nls", env: { NLS_API_BASE_URL: "http://nls.test" } }));
  });
});
