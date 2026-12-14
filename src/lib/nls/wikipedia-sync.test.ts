import { describe, expect, it, vi } from "vitest";
import { checkWikipediaContent, createPoliteFetch, fetchWikipediaRevisionIds, readRevisionId } from "./wikipedia.js";

const page = (extra = "") => `<html>"wgRevisionId":1263910834 <div class="mw-parser-output"></div>${extra}`;

describe("readRevisionId", () => {
  it("reads wgRevisionId from stored content", () => {
    expect(readRevisionId(page())).toBe(1263910834);
  });
  it("returns null when absent", () => {
    expect(readRevisionId("<html></html>")).toBeNull();
  });
});

describe("checkWikipediaContent", () => {
  it("accepts a long page with both markers", () => {
    expect(checkWikipediaContent(page("x".repeat(30_000))).ok).toBe(true);
  });
  it("rejects a 4-character body", () => {
    expect(checkWikipediaContent("null").ok).toBe(false);
  });
  it("rejects a long page without wgRevisionId", () => {
    expect(checkWikipediaContent("mw-parser-output" + "x".repeat(30_000)).ok).toBe(false);
  });
  it("honours minLength", () => {
    expect(checkWikipediaContent(page(), { minLength: 10 }).ok).toBe(true);
  });
});

describe("createPoliteFetch", () => {
  it("sends the User-Agent and retries a 429 honouring Retry-After", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 429, headers: { "Retry-After": "3" } }))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    const sleeps: number[] = [];
    const doFetch = createPoliteFetch({ fetchFn, sleep: async (ms) => void sleeps.push(ms), userAgent: "test-agent", delayMs: 0 });
    const res = await doFetch("https://example.test/");
    expect(res.status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[0][1].headers["User-Agent"]).toBe("test-agent");
    expect(sleeps).toContain(3000);
  });
  it("returns the last response when retries run out", async () => {
    const fetchFn = vi.fn().mockImplementation(async () => new Response("", { status: 503 }));
    const doFetch = createPoliteFetch({ fetchFn, sleep: async () => {}, maxRetries: 2, delayMs: 0 });
    expect((await doFetch("https://example.test/")).status).toBe(503);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
});

describe("fetchWikipediaRevisionIds", () => {
  it("splits 120 titles into 3 requests of at most 50", async () => {
    const doFetch = vi.fn().mockImplementation(async () => Response.json({ query: { pages: [] } }));
    await fetchWikipediaRevisionIds(Array.from({ length: 120 }, (_, i) => `T_${i}`), doFetch);
    expect(doFetch).toHaveBeenCalledTimes(3);
    const sizes = doFetch.mock.calls.map(([u]) => new URL(u).searchParams.get("titles")!.split("|").length);
    expect(sizes).toEqual([50, 50, 20]);
  });
  it("resolves redirects, keyed by the original title, and omits missing pages", async () => {
    const doFetch = vi.fn().mockResolvedValue(
      Response.json({
        query: {
          normalized: [{ from: "f.c. clacton", to: "F.c. clacton" }],
          redirects: [{ from: "F.C. Clacton", to: "Clacton Town F.C." }],
          pages: [
            { title: "Clacton Town F.C.", revisions: [{ revid: 42 }] },
            { title: "Nope", missing: true },
          ],
        },
      }),
    );
    const out = await fetchWikipediaRevisionIds(["F.C._Clacton", "Nope"], doFetch);
    expect(out.get("F.C._Clacton")).toEqual({ title: "Clacton Town F.C.", revisionId: 42 });
    expect(out.has("Nope")).toBe(false);
  });
});
