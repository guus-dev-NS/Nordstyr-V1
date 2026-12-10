// Connector 'connector_mcp': MCP-server (Streamable HTTP, stateless). Resource server: tenant en gebruiker
// komen uit het token, nooit uit een parameter. Lezen alleen goedgekeurde inhoud; de enige schrijvende tool
// (propose_change, besluit Guus 9 dec 2026) dient een voorstel in dat de eigenaar in NordStyr beoordeelt, en
// publiceert nooit. Elke query draait met de RLS-context van de gebruiker, via de governance-module van de tenant.
// Elke tool die inhoud levert (get_context, get_page, get_guardrails) schrijft in dezelfde transactie naar het
// leveringslog (app.deliveries). Nog niet: scope per AI-toepassing en modelbeleid (ai_apps, Fase 2).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { verifyToken, type Identity } from "./auth.js";
import { withContext } from "./db.js";
import { logDelivery } from "./deliveries.js";
import type { Page } from "./modules/types.js";
import { activeModules, governanceFor } from "./modules/registry.js";

const MAX_RESULTS = 10;
const MAX_GUARDRAILS = 50;
const MAX_CONTEXT_PAGES = 5;
const MAX_CONTEXT_CHARS = 40_000;   // totale tekst per get_context: guardrails eerst, dan relevante pagina's
const STOP = new Set(("de het een en van in op te dat die is voor met zijn er niet aan als bij ook om wat hoe wie waar " +
  "welke wanneer moet mag kan wij we ik je jij u onze ons mijn the a an and or of to in on for with is are be how what " +
  "who when where which do does can should our we").split(" "));

/** Zoektermen uit een vraag: woorden van 3+ tekens zonder stopwoorden, maximaal 12. */
export const termsOf = (q: string) =>
  [...new Set(q.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter((w) => !STOP.has(w)).slice(0, 12);

const textOf = (content: unknown) => {
  const t = (content as { text?: unknown } | null)?.text;
  return typeof t === "string" ? t : content == null ? "" : JSON.stringify(content);
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
const notFound = { ...text({ error: "not_found" }), isError: true };

function buildServer(id: Identity) {
  const server = new McpServer({ name: "nordstyr", version: "0.3.0" });
  const run = <T>(fn: Parameters<typeof withContext<T>>[2]) => withContext(id.tenantId, id.userId, fn);

  server.registerTool("get_page", {
    description: "Geeft één goedgekeurde pagina met versie, pad en eigenaar.",
    inputSchema: { id: z.string() },
  }, async ({ id: pageId }) => {
    if (!UUID.test(pageId)) return notFound;
    const page = await run(async (tx) => {
      const p = await (await governanceFor(tx))?.get(tx, pageId);
      if (!p || p.version === null) return null;   // alleen goedgekeurde inhoud naar AI
      await logDelivery(tx, id, "get_page", null, [{ id: p.id, version: p.version }]);
      return p;
    });
    return page ? text(page) : notFound;
  });

  server.registerTool("get_guardrails", {
    description: "Geeft de organisatiebrede kennis die voor elk proces geldt (bijv. HR, legal, compliance, merk): " +
      "goedgekeurde pagina's en verwijzingen naar externe bronnen (PIM, DAM, brandbank). Haal dit eerst op als basiscontext; " +
      "het gaat vóór afdelingskennis.",
    inputSchema: {},
  }, async () => text(await run(async (tx) => {
    const g = (await (await governanceFor(tx))?.guardrails(tx, MAX_GUARDRAILS)) ?? [];
    if (g.length) await logDelivery(tx, id, "get_guardrails", null, g.map((p) => ({ id: p.id, version: p.version })));
    return g;
  })));

  server.registerTool("get_context", {
    description: "Geeft de goedgekeurde context voor een vraag of taak, in één keer: eerst de organisatiebrede " +
      "guardrails (HR, legal, compliance, merk, met verwijzingen naar externe bronnen), daarna de meest relevante " +
      "pagina's uit de bibliotheek, met eigenaar, versie en pad. Alleen wat de gebruiker mag lezen. Gebruik dit als " +
      "eerste stap; guardrails gaan vóór afdelingskennis. Noem bij je antwoord de titel en versie als bron.",
    inputSchema: { question: z.string().min(2).max(2000), max_pages: z.number().int().min(1).max(MAX_CONTEXT_PAGES).optional() },
  }, async ({ question, max_pages }) => text(await run(async (tx) => {
    const gov = await governanceFor(tx);
    if (!gov) return { question, guardrails: [], pages: [] };
    let budget = MAX_CONTEXT_CHARS;
    // Inhoud als tekst, binnen het budget; daarbuiten alleen id en titel (ophalen met get_page).
    const shape = (p: Page) => {
      const full = textOf(p.content);
      const body = full.slice(0, Math.max(0, budget));
      budget -= body.length;
      return { id: p.id, title: p.title, path: p.path, owner: p.owner ?? null, version: p.version,
        sources: p.sources ?? [], text: body, ...(body.length < full.length ? { truncated: true } : {}) };
    };
    const guardrails = (await gov.guardrails(tx, MAX_GUARDRAILS)).map(shape);
    const pages = (await gov.relevant(tx, termsOf(question), max_pages ?? MAX_CONTEXT_PAGES, guardrails.map((g) => g.id))).map(shape);
    await logDelivery(tx, id, "get_context", question, [...guardrails, ...pages].map((p) => ({ id: p.id, version: p.version })));
    return { question, guardrails, pages,
      note: pages.length ? "Organisatiebrede guardrails gaan vóór afdelingskennis. Bij 'truncated' de volledige tekst via get_page."
        : "Geen goedgekeurde pagina's gevonden die bij deze vraag passen (of je mag ze niet lezen). Zeg dat eerlijk; verzin niets." };
  })));

  server.registerTool("search_library", {
    description: `Zoekt in goedgekeurde pagina's. Geeft maximaal ${MAX_RESULTS} titels met id, geen volledige inhoud.`,
    inputSchema: { query: z.string().min(2).max(200) },
  }, async ({ query }) => text(await run(async (tx) => (await governanceFor(tx))?.search(tx, query, MAX_RESULTS) ?? [])));

  server.registerTool("list_library", {
    description: "Toont de structuur van de bibliotheek (kasten, boeken, pagina's): titels en id's, ook van pagina's zonder " +
      "goedgekeurde inhoud. Zonder parent_id de bovenste laag. Gebruik dit om een pagina te vinden voor propose_change.",
    inputSchema: { parent_id: z.string().optional() },
  }, async ({ parent_id }) => {
    if (parent_id && !UUID.test(parent_id)) return text([]);
    return text(await run(async (tx) => (await governanceFor(tx))?.list(tx, parent_id) ?? []));
  });

  server.registerTool("propose_change", {
    description: "Dient een voorstel in voor de inhoud van een pagina (Markdown, de volledige nieuwe tekst). De eigenaar " +
      "beoordeelt het in NordStyr; er wordt nooit iets gepubliceerd. Alleen voor gebruikers die mogen bijdragen.",
    inputSchema: { page_id: z.string(), content: z.string().min(1).max(100_000), summary: z.string().max(2000).optional() },
  }, async ({ page_id, content, summary }) => {
    if (!UUID.test(page_id)) return notFound;
    const v = await run(async (tx) => (await governanceFor(tx))?.addVersion(tx, page_id,
      { format: "markdown", text: content }, "proposed", summary ?? null) ?? null);
    return v ? text({ ...v, message: "Voorstel ingediend. De eigenaar beoordeelt het in NordStyr." }) : notFound;
  });

  return server;
}

export const mcp = new Hono();

const publicUrl = () => process.env.MCP_PUBLIC_URL ?? "http://localhost:8787";
const resourceMetadataUrl = () => `${publicUrl()}/.well-known/oauth-protected-resource`;

// Protected Resource Metadata (RFC 9728): waar een MCP-client een token haalt.
const metadata = (c: Context) => c.json({
  resource: `${publicUrl()}/mcp`,
  authorization_servers: process.env.SUPABASE_URL ? [`${process.env.SUPABASE_URL}/auth/v1`] : [],
  bearer_methods_supported: ["header"],
  resource_name: "NordStyr",
});
mcp.get("/.well-known/oauth-protected-resource", metadata);
mcp.get("/.well-known/oauth-protected-resource/mcp", metadata);

mcp.all("/mcp", async (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer /i, "");
  const identity = token ? await verifyToken(token) : null;
  if (!identity) {
    return c.json({ error: "unauthorized" }, 401, {
      "WWW-Authenticate": `Bearer resource_metadata="${resourceMetadataUrl()}"`,
    });
  }
  // Connector staat uit voor deze tenant: doen alsof hij niet bestaat.
  const enabled = await withContext(identity.tenantId, identity.userId, async (tx) => (await activeModules(tx)).has("connector_mcp"))
    .catch(() => null);
  if (enabled === null) return c.json({ error: "unauthorized" }, 401);
  if (!enabled) return c.json({ error: "not_found" }, 404);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await buildServer(identity).connect(transport);
  return transport.handleRequest(c.req.raw);
});
