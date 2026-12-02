/**
 * Agent — Business logic and LLM interaction layer
 *
 *   Host
 *   └── Agent          ← you are here
 *       └── Gateway
 *           ├── Client 1 ◄──► Server 1
 *           └── Client N ◄──► Server N
 *
 * The Agent is the decision-maker.  It receives user messages from the
 * Host and decides how to respond — which may involve calling MCP tools.
 *
 * Two execution modes:
 *
 *   LLM mode (ANTHROPIC_API_KEY set):
 *     1. Converts MCP tool schemas to Anthropic tool format
 *     2. Sends user message + tools to Claude
 *     3. When Claude returns stop_reason "tool_use", executes each
 *        tool call through the gateway
 *     4. Feeds tool_result blocks back to Claude
 *     5. Repeats until Claude returns stop_reason "end_turn"
 *     6. Returns the final text answer
 *
 *   Keyword fallback (no API key):
 *     Pattern-matches user messages to tools so the demo runs
 *     without an API key.
 *
 * The Agent never connects to servers directly — it only knows about
 * the Gateway interface (listTools, callTool).
 */

import Anthropic from "@anthropic-ai/sdk";
import type {
  MessageParam,
  Tool,
  ContentBlock,
  ToolUseBlock,
  ToolResultBlockParam,
} from "@anthropic-ai/sdk/resources/messages.js";
import { MultiServerGateway, type ToolInfo } from "../client/gateway.js";

export interface AgentResponse {
  thinking: string;
  toolCalls: { tool: string; args: Record<string, unknown>; result: string }[];
  answer: string;
}

export class Agent {
  private gateway: MultiServerGateway;
  private tools: ToolInfo[] = [];
  private anthropic: Anthropic | null = null;
  private model = "claude-sonnet-5-5";
  private conversationHistory: MessageParam[] = [];

  constructor(gateway: MultiServerGateway) {
    this.gateway = gateway;

    if (process.env.ANTHROPIC_API_KEY) {
      this.anthropic = new Anthropic();
    }
  }

  async initialize(): Promise<void> {
    this.tools = await this.gateway.listTools();
  }

  get availableTools(): ToolInfo[] {
    return this.tools;
  }

  get usesLLM(): boolean {
    return this.anthropic !== null;
  }

  clearHistory(): void {
    this.conversationHistory = [];
  }

  async processMessage(userMessage: string): Promise<AgentResponse> {
    if (this.anthropic) {
      return this.processWithLLM(userMessage);
    }
    return this.processWithKeywords(userMessage);
  }

  // ── LLM-powered path ─────────────────────────────────────

  private async processWithLLM(userMessage: string): Promise<AgentResponse> {
    const toolCalls: AgentResponse["toolCalls"] = [];

    // Convert MCP tool schemas to Anthropic tool format
    const anthropicTools: Tool[] = this.tools.map((t) => ({
      name: t.name,
      description: t.description ?? "",
      input_schema: t.inputSchema as Tool["input_schema"],
    }));

    // Append to conversation history
    this.conversationHistory.push({ role: "user", content: userMessage });
    const messages = this.conversationHistory;

    // Tool-use loop: keep going until Claude gives a final text answer
    let response = await this.anthropic!.messages.create({
      model: this.model,
      max_tokens: 1024,
      tools: anthropicTools,
      messages,
    });

    while (response.stop_reason === "tool_use") {
      const assistantContent = response.content;

      // Collect all tool_use blocks from this turn
      const toolUseBlocks = assistantContent.filter(
        (b): b is ToolUseBlock => b.type === "tool_use",
      );

      // Execute each tool call through the gateway
      const toolResults: ToolResultBlockParam[] = [];
      for (const block of toolUseBlocks) {
        const args = (block.input as Record<string, unknown>) ?? {};
        let result: string;
        try {
          result = await this.gateway.callTool(block.name, args);
        } catch (err) {
          result = `Error: ${err instanceof Error ? err.message : String(err)}`;
        }

        toolCalls.push({ tool: block.name, args, result });
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: result,
        });
      }

      // Feed tool results back to Claude
      messages.push({ role: "assistant", content: assistantContent });
      messages.push({ role: "user", content: toolResults });

      response = await this.anthropic!.messages.create({
        model: this.model,
        max_tokens: 1024,
        tools: anthropicTools,
        messages,
      });
    }

    // Preserve the final assistant response in history
    messages.push({ role: "assistant", content: response.content });

    // Extract final text answer
    const textBlocks = response.content.filter(
      (b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text",
    );
    const answer = textBlocks.map((b) => b.text).join("\n");

    return {
      thinking:
        toolCalls.length > 0
          ? `Used ${toolCalls.length} tool(s) to answer.`
          : "Answered without tools.",
      toolCalls,
      answer,
    };
  }

  // ── Keyword fallback (no API key) ─────────────────────────

  private async processWithKeywords(
    userMessage: string,
  ): Promise<AgentResponse> {
    const msg = userMessage.toLowerCase();
    const has = (name: string) => this.tools.some((t) => t.name === name);

    const call = async (tool: string, args: Record<string, unknown>): Promise<AgentResponse> => {
      const result = await this.gateway.callTool(tool, args);
      return {
        thinking: `Keyword match → ${tool}(${JSON.stringify(args)})`,
        toolCalls: [{ tool, args, result }],
        answer: result,
      };
    };

    const term = extractQuoted(userMessage);
    if (msg.includes("search") && term && has("club_search")) {
      return call("club_search", { term });
    }

    const step = msg.match(/\bstep\s*(\d+)/)?.[1];
    if (step && has("search_pyramids")) {
      return call("search_pyramids", { pyramidStep: Number(step) });
    }

    if (/\bclubs?\b/.test(msg) && /\b(list|all)\b/.test(msg) && has("club_list")) {
      return call("club_list", { filter: /\bactive\b/.test(msg) ? "active" : "all" });
    }

    return {
      thinking: "No matching tool found.",
      toolCalls: [],
      answer: `I have these tools: ${this.tools.map((t) => t.name).join(", ")}.`,
    };
  }
}

function extractQuoted(text: string): string | undefined {
  return text.match(/"([^"]+)"/)?.[1];
}
