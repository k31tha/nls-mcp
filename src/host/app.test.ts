import { describe, it, expect, vi } from "vitest";

// Importing app.ts runs main(); stub everything it touches so no server is spawned.
vi.mock("dotenv/config", () => ({}));
vi.mock("../client/gateway.js", () => ({
  MultiServerGateway: vi.fn(function () {
    return { addServer: vi.fn().mockResolvedValue([]), addHttpServer: vi.fn(), close: vi.fn() };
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

const { serverPath } = await import("./app.js");

describe("serverPath", () => {
  it("launches TypeScript sources through pnpm exec tsx, not npx", () => {
    expect(serverPath("nls", true)).toEqual({ command: "pnpm", args: ["exec", "tsx", "src/server/nls.ts"] });
  });

  it("launches compiled builds with node", () => {
    expect(serverPath("nls", false)).toEqual({ command: "node", args: ["build/server/nls.js"] });
  });
});
