import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const examplePath = join(root, ".env.example");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : [];
  });
}

/** Variable name → value for every `NAME=value` line, including commented-out `# NAME=value` lines. */
function exampleEntries(): Map<string, string> {
  const text = readFileSync(examplePath, "utf8");
  return new Map([...text.matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=(.*)$/gm)].map((m) => [m[1], m[2].trim()]));
}

describe(".env.example", () => {
  it("exists, as CLAUDE.md tells contributors to copy it", () => {
    expect(existsSync(examplePath)).toBe(true);
  });

  it("lists every environment variable the source reads", () => {
    const used = new Set(
      sourceFiles(join(root, "src")).flatMap((file) =>
        [...readFileSync(file, "utf8").matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]),
      ),
    );
    const listed = exampleEntries();

    expect([...used].filter((name) => !listed.has(name)).sort()).toEqual([]);
  });

  it("leaves secrets empty", () => {
    const listed = exampleEntries();

    for (const secret of ["ANTHROPIC_API_KEY", "MCP_HTTP_TOKEN"]) {
      expect(listed.get(secret), secret).toBe("");
    }
  });
});
