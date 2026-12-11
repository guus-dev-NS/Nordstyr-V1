// Connector 'connector_mcp': MCP-server (Streamable HTTP, stateless). Resource server: tenant en gebruiker
// komen uit het token, nooit uit een parameter. Lezen alleen goedgekeurde inhoud; de enige schrijvende tool
// (propose_change, besluit Guus 9 dec 2026) dient een voorstel in dat de eigenaar in NordStyr beoordeelt, en
// publiceert nooit. Elke query draait met de RLS-context van de gebruiker, via de governance-module van de tenant.
// Elke tool die inhoud levert (get_context, get_page, get_guardrails) schrijft in dezelfde transactie naar het
// leveringslog (app.deliveries). Wat AI krijgt bepalen de regels per item, koppeling en rol (exposure.ts): geblokkeerd
// of (bij allowlist) niet toegestaan = bestaat niet voor deze AI (404/leeg), ook bij zoeken, bladeren en voorstellen.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { verifyToken, type Identity } from "./auth.js";
import { withContext, type Tx } from "./db.js";
import { rateBody, rateLimit } from "./rate.js";
import { buildContext, MAX_CONTEXT_PAGES, MAX_DOCUMENT_CHARS, MAX_GUARDRAILS, termsOf } from "./context.js";
import { logDelivery } from "./deliveries.js";
import { exposed, filterExposed, loadExposure, restrictive } from "./exposure.js";
import { activeModules, governanceFor, referenceFor } from "./modules/registry.js";

export { termsOf };
const MAX_RESULTS = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });
const notFound = { ...text({ error: "not_found" }), isError: true };

function buildServer(id: Identity) {
  const server = new McpServer({ name: "nordstyr", version: "0.3.0" });
  const run = <T>(fn: Parameters<typeof withContext<T>>[2]) => withContext(id.tenantId, id.userId, fn);
  const rules = (tx: Tx) => loadExposure(tx, id.clientId);

  server.registerTool("get_page", {
    description: "Geeft één goedgekeurd item met versie, pad en eigenaar, of de volledige tekst van een document uit richtlijnen & bronnen.",
    inputSchema: { id: z.string() },
  }, async ({ id: pageId }) => {
    if (!UUID.test(pageId)) return notFound;
    const page = await run(async (tx) => {
      // Bibliotheekpagina of onderwerp uit richtlijnen & bronnen (guardrails); beide alleen gepubliceerd.
      const ref = await referenceFor(tx);
      const e = await rules(tx);
      const p = (await (await governanceFor(tx))?.get(tx, pageId)) ?? (await ref?.get(tx, pageId));
      if (p && !exposed(e, p)) { await logDelivery(tx, id, "get_page", null, [], "mcp", 1); return null; }
      if (p && p.version !== null) {   // alleen goedgekeurde inhoud naar AI
        await logDelivery(tx, id, "get_page", null, [{ id: p.id, version: p.version }]);
        return p;
      }
      // Of een document bij richtlijnen & bronnen: de gelezen tekst (geen versies; iedereen in de tenant leest het).
      const d = await ref?.document?.(tx, pageId, MAX_DOCUMENT_CHARS);
      if (!d) return null;
      if (!exposed(e, d)) { await logDelivery(tx, id, "get_page", null, [], "mcp", 1); return null; }
      await logDelivery(tx, id, "get_page", null, [{ id: d.id, version: null }]);
      return d;
    });
    return page ? text(page) : notFound;
  });

  server.registerTool("get_guardrails", {
    description: "Geeft de richtlijnen & bronnen die voor elk proces geldt (bijv. HR, legal, compliance, merk): " +
      "goedgekeurde onderwerpen, verwijzingen naar externe bronnen (PIM, DAM, brandbank) en documenten (lees een document met get_page en zijn id). Haal dit eerst op als basiscontext; " +
      "het gaat vóór afdelingskennis.",
    inputSchema: {},
  }, async () => text(await run(async (tx) => {
    const { items: g, withheld } = filterExposed(await rules(tx), (await (await referenceFor(tx))?.guardrails(tx, MAX_GUARDRAILS)) ?? []);
    if (g.length || withheld) await logDelivery(tx, id, "get_guardrails", null, g.map((p) => ({ id: p.id, version: p.version })), "mcp", withheld);
    return g;
  })));

  server.registerTool("get_context", {
    description: "Geeft de goedgekeurde context voor een vraag of taak, in één keer: eerst de organisatiebrede " +
      "guardrails (HR, legal, compliance, merk, met verwijzingen naar externe bronnen en passages uit hun documenten), daarna de meest relevante " +
      "passages uit hun documenten en de meest relevante pagina's uit de kennisbank, met eigenaar, versie en pad. Alleen wat de gebruiker mag lezen. Gebruik dit als " +
      "eerste stap; guardrails gaan vóór afdelingskennis. Noem bij je antwoord de titel en versie als bron.",
    inputSchema: { question: z.string().min(2).max(2000), max_pages: z.number().int().min(1).max(MAX_CONTEXT_PAGES).optional() },
  }, async ({ question, max_pages }) => text(await run(async (tx) => {
    const r = await buildContext(tx, question, max_pages ?? MAX_CONTEXT_PAGES, await rules(tx));
    await logDelivery(tx, id, "get_context", question, [...r.guardrails, ...r.documents, ...r.pages].map((p) => ({ id: p.id, version: p.version })), "mcp", r.withheld);
    return r;
  })));

  // Neutrale namen (search_knowledge/list_knowledge); de oude namen blijven werken.
  const searchDesc = `Zoekt in goedgekeurde inhoud. Geeft maximaal ${MAX_RESULTS} titels met id, geen volledige inhoud.`;
  const searchShape = { query: z.string().min(2).max(200) };
  const searchFn = async ({ query }: { query: string }) =>
    text(await run(async (tx) => {
      const gov = await governanceFor(tx);
      const e = await rules(tx);
      if (!restrictive(e)) return (await gov?.search(tx, query, MAX_RESULTS)) ?? [];
      // Met regels: per treffer het kruimelpad ophalen (hoogstens 3x MAX_RESULTS) en toetsen.
      const out = [];
      for (const item of (await gov?.search(tx, query, MAX_RESULTS * 3)) ?? []) {
        if (out.length >= MAX_RESULTS) break;
        const p = await gov?.get(tx, item.id);
        if (p && exposed(e, p)) out.push(item);
      }
      return out;
    }));
  const listDesc = "Toont de structuur van de kennisbank (de lagen en items van de gekozen methodiek): titels en id's, ook van items zonder " +
    "goedgekeurde inhoud. Zonder parent_id de bovenste laag. Gebruik dit om een item te vinden voor propose_change.";
  const listShape = { parent_id: z.string().optional() };
  const listFn = async ({ parent_id }: { parent_id?: string }) => {
    if (parent_id && !UUID.test(parent_id)) return text([]);
    return text(await run(async (tx) => {
      const gov = await governanceFor(tx);
      const e = await rules(tx);
      if (!restrictive(e)) return (await gov?.list(tx, parent_id)) ?? [];
      // Een kind erft de regels van zijn ouder: toets het kind met het kruimelpad van de ouder.
      const parent = parent_id ? ((await gov?.get(tx, parent_id)) ?? { id: parent_id }) : null;
      const trail = parent ? [...("trail" in parent ? parent.trail ?? [] : []), { id: parent.id }] : [];
      return ((await gov?.list(tx, parent_id)) ?? []).filter((item) => exposed(e, { id: item.id, trail }));
    }));
  };
  for (const name of ["search_knowledge", "search_library"]) server.registerTool(name, { description: searchDesc, inputSchema: searchShape }, searchFn);
  for (const name of ["list_knowledge", "list_library"]) server.registerTool(name, { description: listDesc, inputSchema: listShape }, listFn);

  server.registerTool("propose_change", {
    description: "Dient een voorstel in voor de inhoud van een item (Markdown, de volledige nieuwe tekst). De eigenaar " +
      "beoordeelt het in NordStyr; er wordt nooit iets gepubliceerd. Alleen voor gebruikers die mogen bijdragen.",
    inputSchema: { page_id: z.string(), content: z.string().min(1).max(100_000), summary: z.string().max(2000).optional() },
  }, async ({ page_id, content, summary }) => {
    if (!UUID.test(page_id)) return notFound;
    const v = await run(async (tx) => {
      const gov = await governanceFor(tx);
      const p = await gov?.get(tx, page_id);
      if (!exposed(await rules(tx), p ?? { id: page_id })) return null;
      return gov?.addVersion(tx, page_id,
      { format: "markdown", text: content }, "proposed", summary ?? null) ?? null;
    });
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
  const blocked = await rateLimit(identity).catch(() => null);
  if (blocked) return c.json(rateBody(blocked), 429, { "Retry-After": String(blocked.retryAfter) });
  // Connector staat uit voor deze tenant: doen alsof hij niet bestaat.
  const enabled = await withContext(identity.tenantId, identity.userId, async (tx) => (await activeModules(tx)).has("connector_mcp"))
    .catch(() => null);
  if (enabled === null) return c.json({ error: "unauthorized" }, 401);
  if (!enabled) return c.json({ error: "not_found" }, 404);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await buildServer(identity).connect(transport);
  return transport.handleRequest(c.req.raw);
});
