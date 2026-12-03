import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// docs/NLS.yaml is the upstream API contract that src/lib/nls is written against.
const spec = readFileSync(new URL("../../../docs/NLS.yaml", import.meta.url), "utf8");

describe("docs/NLS.yaml", () => {
  it("defines every component schema it references", () => {
    const referenced = new Set([...spec.matchAll(/\$ref: "#\/components\/schemas\/(\w+)"/g)].map((m) => m[1]));
    const componentsBlock = spec.slice(spec.indexOf("\ncomponents:"));
    const defined = new Set([...componentsBlock.matchAll(/^ {4}(\w+):\s*$/gm)].map((m) => m[1]));

    expect([...referenced].filter((name) => !defined.has(name))).toEqual([]);
  });
});
