import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("dotenv/config", () => ({}));
vi.mock("cors", () => ({ default: vi.fn(() => vi.fn()) }));

// Shared app mock — same object across resets so we can assert on it
const mockApp = {
  use: vi.fn().mockReturnThis(),
  get: vi.fn().mockReturnThis(),
  post: vi.fn().mockReturnThis(),
  listen: vi.fn().mockReturnThis(),
};

vi.mock("express", () => {
  const e = Object.assign(vi.fn(() => mockApp), {
    json: vi.fn(() => vi.fn()),
  });
  return { default: e };
});

// Makes process.exit actually stop execution — needed so uninitialised agent
// is never reached by route handlers after a mocked startup failure.
function mockExit() {
  return vi
    .spyOn(process, "exit")
    .mockImplementation((_code?: number | string | null): never => {
      throw new Error("process.exit called");
    });
}

describe("api server startup", () => {
  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("calls process.exit(1) and logs to stderr when MCP connection fails", async () => {
    vi.doMock("../client/gateway.js", () => ({
      mcpHttpAuthHeaders: vi.fn(() => ({ Authorization: "Bearer test-token" })),
      MultiServerGateway: vi.fn(function () {
        return {
          addHttpServer: vi.fn().mockRejectedValue(new Error("ECONNREFUSED")),
        };
      }),
    }));
    vi.doMock("../agent/agent.js", () => ({
      Agent: vi.fn(function () {
        return { initialize: vi.fn(), availableTools: [] };
      }),
    }));

    const exitSpy = mockExit();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(import("./server.js")).rejects.toThrow("process.exit called");

    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringMatching(/^\[API\] Failed to connect to MCP HTTP server:/),
      expect.any(Error),
    );
    expect(mockApp.listen).not.toHaveBeenCalled();
  });

  it("initialises the agent and starts listening when MCP connection succeeds", async () => {
    const mockInitialize = vi.fn().mockResolvedValue(undefined);
    const addHttpServer = vi.fn().mockResolvedValue(undefined);
    vi.doMock("../client/gateway.js", () => ({
      mcpHttpAuthHeaders: vi.fn(() => ({ Authorization: "Bearer test-token" })),
      MultiServerGateway: vi.fn(function () {
        return { addHttpServer };
      }),
    }));
    vi.doMock("../agent/agent.js", () => ({
      Agent: vi.fn(function () {
        return { initialize: mockInitialize, availableTools: [] };
      }),
    }));

    const exitSpy = mockExit();

    await import("./server.js");

    expect(exitSpy).not.toHaveBeenCalled();
    expect(mockInitialize).toHaveBeenCalledOnce();
    expect(mockApp.listen).toHaveBeenCalledOnce();
    expect(addHttpServer).toHaveBeenCalledWith(expect.objectContaining({ headers: { Authorization: "Bearer test-token" } }));
  });
});

type Handler = (req: { body: unknown }, res: MockRes) => Promise<void> | void;
type MockRes = { status: ReturnType<typeof vi.fn>; json: ReturnType<typeof vi.fn> };

function route(path: string): Handler {
  const call = mockApp.post.mock.calls.find((c) => c[0] === path);
  if (!call) throw new Error(`no POST ${path} route`);
  return call[1] as Handler;
}

function mockRes(): MockRes {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  return res;
}

async function chat(sessionId: string | undefined, message: string): Promise<unknown> {
  const res = mockRes();
  await route("/api/chat")({ body: { sessionId, message } }, res);
  return res.json.mock.calls[0]?.[0];
}

describe("api chat sessions", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-222222222222";

  afterEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  async function startServer() {
    vi.doMock("../client/gateway.js", () => ({
      mcpHttpAuthHeaders: vi.fn(() => ({ Authorization: "Bearer test-token" })),
      MultiServerGateway: vi.fn(function () {
        return { addHttpServer: vi.fn().mockResolvedValue(undefined) };
      }),
    }));
    // Each fake agent answers with every message it has seen, so shared history shows up in the answer.
    vi.doMock("../agent/agent.js", () => ({
      Agent: vi.fn(function () {
        const history: string[] = [];
        return {
          initialize: vi.fn().mockResolvedValue(undefined),
          availableTools: [],
          processMessage: vi.fn(async (message: string) => {
            history.push(message);
            return { answer: history.join("|") };
          }),
          clearHistory: vi.fn(() => {
            history.length = 0;
          }),
        };
      }),
    }));
    mockExit();
    vi.spyOn(console, "log").mockImplementation(() => {});
    await import("./server.js");
  }

  it("keeps a separate conversation for each session", async () => {
    await startServer();

    await chat(A, "a1");
    await chat(B, "b1");

    expect(await chat(A, "a2")).toEqual({ answer: "a1|a2" });
    expect(await chat(B, "b2")).toEqual({ answer: "b1|b2" });
  });

  it("resets only the requesting session", async () => {
    await startServer();
    await chat(A, "a1");
    await chat(B, "b1");

    const res = mockRes();
    await route("/api/chat/reset")({ body: { sessionId: A } }, res);

    expect(res.json).toHaveBeenCalledWith({ ok: true });
    expect(await chat(A, "a2")).toEqual({ answer: "a2" });
    expect(await chat(B, "b2")).toEqual({ answer: "b1|b2" });
  });

  it("drops the least recently used session once 100 are open", async () => {
    await startServer();
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

    await chat(A, "a1");
    await chat(B, "b1");
    for (let n = 1; n <= 98; n++) await chat(id(n), "x");
    await chat(A, "a2"); // A is now the most recently used
    await chat(id(99), "x"); // 101st session: evicts B, the least recently used

    expect(await chat(A, "a3")).toEqual({ answer: "a1|a2|a3" });
    expect(await chat(B, "b2")).toEqual({ answer: "b2" });
  });

  it("rejects a chat request without a valid sessionId", async () => {
    await startServer();

    for (const sessionId of [undefined, "not-a-uuid"]) {
      const res = mockRes();
      await route("/api/chat")({ body: { sessionId, message: "hi" } }, res);
      expect(res.status).toHaveBeenCalledWith(400);
    }
  });
});
