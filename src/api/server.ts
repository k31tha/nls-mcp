/**
 * API Server — Express backend for the React chat UI
 *
 * Initializes the MCP Gateway + Agent on startup (HTTP transport),
 * then exposes:
 *   POST /api/chat        — { sessionId, message }: send a user message, get an AgentResponse
 *   POST /api/chat/reset  — { sessionId }: clear that session's conversation
 *   GET  /api/tools       — list available tools
 *
 * Each sessionId (a UUID the browser generates) gets its own Agent, so
 * conversations are not shared between browser sessions.
 *
 * Requires the MCP HTTP server running (`pnpm dev:server:http`).
 */

import "dotenv/config";
import express from "express";
import cors from "cors";
import { z } from "zod";
import { MultiServerGateway, mcpHttpAuthHeaders } from "../client/gateway.js";
import { Agent } from "../agent/agent.js";

const app = express();
app.use(cors());
app.use(express.json());

// ── Initialize Gateway + Agent ──────────────────────────────
console.log("[API] Connecting to MCP servers...");
const gateway = new MultiServerGateway();
const baseUrl = process.env.MCP_HTTP_BASE_URL ?? "http://localhost:3000";

let agent!: Agent;
try {
  await gateway.addHttpServer({
    name: "nls",
    url: `${baseUrl}/mcp/nls`,
    headers: mcpHttpAuthHeaders(),
  });
  console.log("[API] NLS server connected.");

  agent = new Agent(gateway);
  await agent.initialize();

  console.log(`[API] Agent ready with ${agent.availableTools.length} tools.`);
} catch (error) {
  console.error("[API] Failed to connect to MCP HTTP server:", error);
  process.exit(1);
}

// ── Routes ──────────────────────────────────────────────────

const SessionSchema = z.object({ sessionId: z.string().uuid() });
const ChatRequestSchema = SessionSchema.extend({ message: z.string().min(1) });

// One Agent (and so one conversation history) per session. Bounded: when the limit is
// reached, the least recently used session is dropped. Map order is kept as use order.
const MAX_SESSIONS = 100;
const sessions = new Map<string, Promise<Agent>>();

function getSessionAgent(sessionId: string): Promise<Agent> {
  let session = sessions.get(sessionId);
  if (session) {
    sessions.delete(sessionId);
  } else {
    if (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
    const created = new Agent(gateway);
    session = created.initialize().then(() => created);
    session.catch(() => sessions.delete(sessionId));
  }
  sessions.set(sessionId, session);
  return session;
}

app.get("/api/tools", (_req, res) => {
  res.json(agent.availableTools);
});

app.post("/api/chat/reset", (req, res) => {
  const parsed = SessionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request" });
    return;
  }
  sessions.delete(parsed.data.sessionId);
  res.json({ ok: true });
});

app.post("/api/chat", async (req, res) => {
  const parsed = ChatRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request" });
    return;
  }
  try {
    const sessionAgent = await getSessionAgent(parsed.data.sessionId);
    const response = await sessionAgent.processMessage(parsed.data.message);
    res.json(response);
  } catch (error) {
    console.error("[API] Error processing message:", error);
    res.status(500).json({ error: "Failed to process message" });
  }
});

// ── Start ───────────────────────────────────────────────────
const PORT = parseInt(process.env.API_PORT ?? "3001", 10) || 3001;
app.listen(PORT, () => {
  console.log(`[API] Server listening on http://localhost:${PORT}`);
});
