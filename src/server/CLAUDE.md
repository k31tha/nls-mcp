# Server

MCP tool servers. Two entry points: `nls.ts` (stdio) and `http.ts` (Streamable HTTP via Express). Both register the same tool sets from `tools/`.

## Adding a tool

Register inside the relevant `register*Tools` function in `tools/` with `server.registerTool`. `inputSchema` is a Zod raw shape (an object of Zod fields, not `z.object(...)`). For an NLS endpoint, use the `apiCall` helper, as the tools in `nls-tools.ts` do:

```ts
server.registerTool(
  "tool_name",
  {
    description: "What the tool does and when to use it.",
    inputSchema: {
      input: z.string().describe("What this argument is"),
    },
  },
  ({ input }) => apiCall(`${NLS_API.v2}/SomeApi/Thing/${encodeURIComponent(input)}`, undefined, ThingSchema),
);
```

`apiCall` wraps `fetchJson`. It returns `{ content: [{ type: "text", text }] }` on success, and on an HTTP, fetch or Zod validation error it returns the same shape with `isError: true` instead of throwing. Handlers that don't use it must return that shape themselves, catching errors into `isError: true` results.

Validate all NLS API responses with a Zod schema (the third `apiCall` / `fetchJson` argument), and pass user input that goes into a URL path through `encodeURIComponent`.

## League scraper tools

@tools/LEAGUE-SCRAPER.md
