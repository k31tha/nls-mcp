import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Agent } from "./agent.js";
import type { MultiServerGateway, ToolInfo } from "../client/gateway.js";

const NLS_TOOLS: ToolInfo[] = ["club_list", "club_search", "search_pyramids", "get_pyramid"].map((name) => ({
  name,
  inputSchema: {},
}));

function buildAgent(tools: ToolInfo[] = NLS_TOOLS) {
  const callTool = vi.fn().mockResolvedValue('[{"ClubName":"Test FC"}]');
  const gateway = { listTools: vi.fn().mockResolvedValue(tools), callTool } as unknown as MultiServerGateway;
  return { agent: new Agent(gateway), callTool };
}

describe("Agent keyword fallback", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
  });

  afterEach(() => {
    if (savedKey !== undefined) process.env.ANTHROPIC_API_KEY = savedKey;
  });

  it("lists active clubs via club_list when asked for active clubs", async () => {
    const { agent, callTool } = buildAgent();
    await agent.initialize();

    const response = await agent.processMessage("List all active clubs in Non League Social");

    expect(callTool).toHaveBeenCalledWith("club_list", { filter: "active" });
    expect(response.toolCalls).toHaveLength(1);
    expect(response.answer).toBe('[{"ClubName":"Test FC"}]');
  });

  it("lists every club when the message does not say active", async () => {
    const { agent, callTool } = buildAgent();
    await agent.initialize();

    await agent.processMessage("list all clubs, including inactive ones");

    expect(callTool).toHaveBeenCalledWith("club_list", { filter: "all" });
  });

  it("searches clubs by the quoted term", async () => {
    const { agent, callTool } = buildAgent();
    await agent.initialize();

    await agent.processMessage('search for "Halifax"');

    expect(callTool).toHaveBeenCalledWith("club_search", { term: "Halifax" });
  });

  it("searches pyramids by step number", async () => {
    const { agent, callTool } = buildAgent();
    await agent.initialize();

    await agent.processMessage("which leagues are at step 6?");

    expect(callTool).toHaveBeenCalledWith("search_pyramids", { pyramidStep: 6 });
  });

  it("never calls a tool the gateway does not expose", async () => {
    const { agent, callTool } = buildAgent([{ name: "get_pyramid", inputSchema: {} }]);
    await agent.initialize();

    const response = await agent.processMessage("List all active clubs");

    expect(callTool).not.toHaveBeenCalled();
    expect(response.answer).toBe("I have these tools: get_pyramid.");
  });

  it("answers with the tool list instead of throwing for removed demo keywords", async () => {
    const { agent, callTool } = buildAgent();
    await agent.initialize();

    const response = await agent.processMessage('what is the weather in "London"? calculate 2 + 3');

    expect(callTool).not.toHaveBeenCalled();
    expect(response.toolCalls).toEqual([]);
    expect(response.answer).toMatch(/^I have these tools: /);
  });
});
