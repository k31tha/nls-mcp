/**
 * MCP HTTP Server — Express entry point
 *
 * Hosts the NLS MCP server on a single Express app
 * using the SDK's Streamable HTTP transport with path-based routing:
 *
 *   POST /mcp/nls  — NLS server
 *
 * Runs in stateless mode: each POST creates a fresh transport + server,
 * so no session state is kept between requests.
 *
 * Every request must send `Authorization: Bearer <MCP_HTTP_TOKEN>`; the server
 * refuses to start without MCP_HTTP_TOKEN.
 */

import "dotenv/config";
import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import type { NextFunction, Request, Response } from "express";
import { registerNlsTools } from "./tools/nls-tools.js";
import { registerLeagueScraperTools } from "./tools/league-scraper-tools.js";

export function createNlsServer(): McpServer {
  const server = new McpServer({ name: "nls", version: "1.0.0" });
  registerNlsTools(server);
  registerLeagueScraperTools(server);
  return server;
}

function debugLog(message: string): void {
  if (process.env.DEBUG === "1" || process.env.DEBUG === "true") console.error("[bearerAuth]", message);
}

/** Why a request failed the token check, for the debug log. Never includes the token itself. */
function rejectionReason(header: string | undefined): string {
  if (!header) return "no Authorization header";
  if (!header.startsWith("Bearer ")) return "not a Bearer token";
  return `token mismatch (${header.length - "Bearer ".length} chars)`;
}

/**
 * Express middleware that lets a request through only if it carries
 * `Authorization: Bearer <token>`, compared in constant time.
 * With DEBUG=1 or DEBUG=true it logs each outcome to stderr, without the token.
 */
export function bearerAuth(token: string) {
  const expected = Buffer.from(`Bearer ${token}`);
  return (req: Request, res: Response, next: NextFunction): void => {
    const given = Buffer.from(req.headers.authorization ?? "");
    if (given.length === expected.length && timingSafeEqual(given, expected)) {
      debugLog(`${req.method} ${req.path}: accepted`);
      next();
      return;
    }
    debugLog(`${req.method} ${req.path}: rejected — ${rejectionReason(req.headers.authorization)}`);
    res
      .status(401)
      .set("WWW-Authenticate", "Bearer")
      .json({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" }, id: null });
  };
}

/**
 * Wire up POST/GET/DELETE handlers for a given path and server factory,
 * each behind the bearer token check.
 */
function mountMcpEndpoint(
  app: ReturnType<typeof createMcpExpressApp>,
  path: string,
  createServer: () => McpServer,
  token: string,
): void {
  const auth = bearerAuth(token);

  app.post(path, auth, async (req: Request, res: Response) => {
    const server = createServer();
    try {
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      res.on("close", () => {
        transport.close();
        server.close();
      });
    } catch (error) {
      console.error(`Error handling POST ${path}:`, error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    }
  });

  app.get(path, auth, async (_req: Request, res: Response) => {
    res.writeHead(405).end(
      JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed." },
        id: null,
      }),
    );
  });

  app.delete(path, auth, async (_req: Request, res: Response) => {
    res.writeHead(405).end(
      JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed." },
        id: null,
      }),
    );
  });
}

// ── Bootstrap ────────────────────────────────────────────────

const TOKEN = process.env.MCP_HTTP_TOKEN;
if (!TOKEN) {
  console.error("MCP_HTTP_TOKEN is required: set it in .env to the bearer token clients must send.");
  process.exit(1);
}

// Stay on loopback unless MCP_HTTP_HOST opts out.
// The same host must reach both calls: createMcpExpressApp only applies its
// DNS rebinding protection, and listen only restricts the interface, for it.
const HOST = process.env.MCP_HTTP_HOST ?? "127.0.0.1";
const app = createMcpExpressApp({ host: HOST });

mountMcpEndpoint(app, "/mcp/nls", createNlsServer, TOKEN);

const PORT = parseInt(process.env.PORT ?? "3000", 10);
app.listen(PORT, HOST, () => {
  console.log(`MCP HTTP Server listening on ${HOST}:${PORT}`);
  console.log(`  NLS: http://localhost:${PORT}/mcp/nls`);
});
