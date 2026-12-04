// MCP-server (Streamable HTTP, stateless). Resource server: tenant en gebruiker komen uit het token,
// nooit uit een parameter. Alleen lezende tools; elke query draait met de RLS-context van de gebruiker.
// Nog niet: scope per AI-toepassing en modelbeleid (ai_apps), logging in deliveries.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Hono } from "hono";
import { z } from "zod";
import { verifyToken, type Identity } from "./auth.js";
import { withContext } from "./db.js";

const MAX_RESULTS = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
const notFound = { ...text({ error: "not_found" }), isError: true };

function buildServer(id: Identity) {
  const server = new McpServer({ name: "nordstyr", version: "0.1.0" });
  const run = <T>(fn: Parameters<typeof withContext<T>>[2]) => withContext(id.tenantId, id.userId, fn);

  server.registerTool("get_page", {
    description: "Geeft één goedgekeurde pagina met versie, pad en eigenaar.",
    inputSchema: { id: z.string() },
  }, async ({ id: nodeId }) => {
    if (!UUID.test(nodeId)) return notFound;
    const page = await run(async (tx) => {
      const [p] = await tx`
        select n.id, n.title, v.version, v.content, u.display_name as owner
        from app.nodes n
        join app.node_versions v on v.node_id = n.id and v.status = 'published'
        left join app.users u on u.id = n.owner_user_id
        where n.id = ${nodeId}`;
      if (!p) return null;
      const path = await tx`
        with recursive up as (
          select id, parent_id, title, 0 as d from app.nodes where id = ${nodeId}
          union all select n.id, n.parent_id, n.title, up.d + 1 from app.nodes n join up on n.id = up.parent_id)
        select title from up order by d desc`;
      return { ...p, path: path.map((r) => r.title) };
    });
    return page ? text(page) : notFound;
  });

  server.registerTool("search_library", {
    description: `Zoekt in goedgekeurde pagina's. Geeft maximaal ${MAX_RESULTS} titels met id, geen volledige inhoud.`,
    inputSchema: { query: z.string().min(2).max(200) },
  }, async ({ query }) => {
    const like = `%${query.replace(/[\\%_]/g, (m) => "\\" + m)}%`;
    const rows = await run((tx) => tx`
      select n.id, n.title
      from app.nodes n
      join app.node_versions v on v.node_id = n.id and v.status = 'published'
      where n.title ilike ${like} or v.content::text ilike ${like}
      order by (n.title ilike ${like}) desc, n.title
      limit ${MAX_RESULTS}`);
    return text(rows);
  });

  return server;
}

export const mcp = new Hono();

const resourceMetadataUrl = () => `${process.env.MCP_PUBLIC_URL ?? "http://localhost:8787"}/.well-known/oauth-protected-resource`;

// Protected Resource Metadata (RFC 9728): waar een MCP-client een token haalt.
mcp.get("/.well-known/oauth-protected-resource", (c) => c.json({
  resource: `${process.env.MCP_PUBLIC_URL ?? "http://localhost:8787"}/mcp`,
  authorization_servers: process.env.SUPABASE_URL ? [`${process.env.SUPABASE_URL}/auth/v1`] : [],
  bearer_methods_supported: ["header"],
}));

mcp.all("/mcp", async (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer /i, "");
  const identity = token ? await verifyToken(token) : null;
  if (!identity) {
    return c.json({ error: "unauthorized" }, 401, {
      "WWW-Authenticate": `Bearer resource_metadata="${resourceMetadataUrl()}"`,
    });
  }
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await buildServer(identity).connect(transport);
  return transport.handleRequest(c.req.raw);
});
