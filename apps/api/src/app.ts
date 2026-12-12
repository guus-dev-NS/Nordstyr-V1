import { Hono } from "hono";
import { z } from "zod";
import { cors } from "hono/cors";
import { verifyToken, type Identity } from "./auth.js";
import { withContext } from "./db.js";
import { rateBody, rateLimit } from "./rate.js";
import { pgStatus } from "./errors.js";
import { admin } from "./admin.js";
import { audit } from "./audit.js";
import { deliveries, overview } from "./deliveries.js";
import { settings } from "./settings.js";
import { agents } from "./agents.js";
import { exposure } from "./exposure.routes.js";
import { governAi } from "./govern_ai.js";
import { graph, links } from "./links.js";
import { library } from "./modules/gov_library.routes.js";
import { reference } from "./modules/ref_data.routes.js";
import { buildContext, MAX_CONTEXT_PAGES } from "./context.js";
import { loadExposure } from "./exposure.js";
import { logDelivery } from "./deliveries.js";
import { governanceFor, referenceFor } from "./modules/registry.js";

type Env = { Variables: { identity: Identity } };
export const app = new Hono<Env>();

// Webapp (headless) op een eigen domein: alleen origins uit WEB_ORIGIN (komma-gescheiden).
const webOrigins = (process.env.WEB_ORIGIN ?? "http://localhost:5173").split(",").map((o) => o.trim());
app.use("*", cors({ origin: (o) => (webOrigins.includes(o) ? o : null), allowHeaders: ["authorization", "content-type"],
  allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"] }));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = { error: "not_found" };

app.get("/health", (c) => c.json({ ok: true }));

app.use("/v1/*", async (c, next) => {
  const token = c.req.header("authorization")?.replace(/^Bearer /i, "");
  const identity = token ? await verifyToken(token) : null;
  if (!identity) return c.json({ error: "unauthorized" }, 401);
  c.set("identity", identity);
  const blocked = await rateLimit(identity);
  if (blocked) return c.json(rateBody(blocked), 429, { "Retry-After": String(blocked.retryAfter) });
  await next();
});

app.onError((e, c) => {
  // Ongeldige context (gebruiker niet (meer) actief in deze tenant) = niet ingelogd.
  if ((e as { code?: string }).code === "42501") return c.json({ error: "unauthorized" }, 401);
  const mapped = pgStatus(e);
  if (mapped) return c.json(mapped.body, mapped.status);
  console.error(e);
  return c.json({ error: "internal" }, 500);
});

const run = <T>(c: { get: (k: "identity") => Identity }, fn: Parameters<typeof withContext<T>>[2]) =>
  withContext(c.get("identity").tenantId, c.get("identity").userId, fn);

app.get("/v1/me", async (c) => {
  const me = await run(c, async (tx) => {
    const [user] = await tx`select id, email, display_name from app.users where id = app.current_user_id()`;
    const roles = await tx`
      select r.name as role, d.name as department, l.name as level
      from app.user_roles ur join app.roles r on r.id = ur.role_id
      left join app.departments d on d.id = ur.department_id
      left join app.org_levels l on l.id = ur.org_level_id
      where ur.user_id = app.current_user_id()`;
    const [can] = await tx`select app.has_permission('access.manage') as access_manage,
      app.has_permission('users.manage') as users_manage, app.has_permission('tenant.settings') as tenant_settings,
      app.has_permission('audit.read') as audit_read`;
    // Eigenaar van richtlijnen & bronnen beheert die onder Instellingen, ook zonder beheerrechten.
    const ref = await referenceFor(tx);
    return { ...user, roles, can: { ...can, reference_owner: ref ? await ref.owns(tx) : false } };
  });
  return c.json(me);
});

// Methodiek van de tenant (lagen, namen, vlaggen), zodat de web de ladder niet hoeft te kennen. Geen module = 404.
app.get("/v1/methodology", async (c) => {
  const m = await run(c, async (tx) => (await governanceFor(tx))?.describe(tx) ?? null);
  return m ? c.json(m) : c.json(notFound, 404);
});

// Meldingen (bel): de module levert de items, de kern houdt "gelezen" bij. Geen module = lege lijst.
app.get("/v1/notifications", async (c) => {
  const items = await run(c, async (tx) => (await governanceFor(tx))?.notifications?.(tx) ?? []);
  return c.json({ items, unread: items.filter((i) => i.unread).length });
});
app.post("/v1/notifications/seen", async (c) => {
  await run(c, (tx) => tx`insert into app.notification_state (tenant_id, user_id, seen_at)
    values (app.current_tenant(), app.current_user_id(), now())
    on conflict (tenant_id, user_id) do update set seen_at = now()`);
  return c.body(null, 204);
});

// Keuzelijsten om zichtbaarheid toe te kennen (kern: personen, groepen, rollen, afdelingen, niveaus).
// Alleen voor wie access.manage heeft of volgens de module ergens eigenaar is; anders 404.
app.get("/v1/directory", async (c) => {
  const r = await run(c, async (tx) => {
    const [{ ok }] = await tx`select app.has_permission('access.manage') as ok`;
    if (!ok && !(await (await governanceFor(tx))?.ownsAnything?.(tx))) return null;
    const [users, groups, roles, departments, levels] = await Promise.all([
      tx`select id, coalesce(display_name, email) as name from app.users where status = 'active' order by 2`,
      tx`select id, name from app.groups order by name`,
      tx`select id, name from app.roles order by name`,
      tx`select id, name, parent_id from app.departments order by name`,
      tx`select id, name, rank from app.org_levels order by rank`]);
    return { users, groups, roles, departments, levels };
  });
  return r ? c.json(r) : c.json({ error: "not_found" }, 404);
});

// Werkbak en reviewcyclus: de module levert en wijzigt, de kern routeert. Geen module of geen recht = 404/lege lijst.
app.get("/v1/proposals", async (c) => c.json(await run(c, async (tx) => (await governanceFor(tx))?.proposals?.(tx) ?? [])));
app.get("/v1/review-due", async (c) => c.json(await run(c, async (tx) => (await governanceFor(tx))?.reviewDue?.(tx) ?? [])));
app.post("/v1/nodes/:id/versions/:v/publish", async (c) => {
  const v = Number(c.req.param("v")), id = c.req.param("id");
  if (!UUID.test(id) || !Number.isInteger(v)) return c.json(notFound, 404);
  const r = await run(c, async (tx) => (await governanceFor(tx))?.publish?.(tx, id, v) ?? null);
  return r ? c.json(r) : c.json(notFound, 404);
});
app.post("/v1/nodes/:id/versions/:v/reject", async (c) => {
  const v = Number(c.req.param("v")), id = c.req.param("id");
  if (!UUID.test(id) || !Number.isInteger(v)) return c.json(notFound, 404);
  const b = z.object({ reason: z.string().trim().min(1).max(2000) }).safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const r = await run(c, async (tx) => (await governanceFor(tx))?.reject?.(tx, id, v, b.data.reason) ?? null);
  return r ? c.json(r) : c.json(notFound, 404);
});
app.post("/v1/nodes/:id/review", async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json(notFound, 404);
  const r = await run(c, async (tx) => (await governanceFor(tx))?.confirmReview?.(tx, id) ?? null);
  return r ? c.json(r) : c.json(notFound, 404);
});

// Inhoud komt uit de governance-module van de tenant (nu de kennisbank). Geen module, geen recht
// of onbekend = 404 (bestaan lekt niet).
app.get("/v1/nodes/:id", async (c) => {
  const id = c.req.param("id");
  if (!UUID.test(id)) return c.json(notFound, 404);
  const page = await run(c, async (tx) => (await governanceFor(tx))?.get(tx, id) ?? null);
  return page ? c.json(page) : c.json(notFound, 404);
});

app.get("/v1/nodes", async (c) => {
  const parent = c.req.query("parent");
  if (parent && !UUID.test(parent)) return c.json([]);
  return c.json(await run(c, async (tx) => (await governanceFor(tx))?.list(tx, parent) ?? []));
});
// "Test de context" op de startpagina: dezelfde samenstelling als get_context, met de rechten van de gebruiker.
// Wordt gelogd in het leveringslog (kanaal api, dus als "NordStyr-app").
app.get("/v1/context-test/suggestions", async (c) =>
  c.json({ items: await run(c, async (tx) => (await governanceFor(tx))?.suggestions?.(tx, 3) ?? []) }));
app.post("/v1/context-test", async (c) => {
  const q = ((await c.req.json().catch(() => null)) as { question?: unknown } | null)?.question;
  if (typeof q !== "string" || q.trim().length < 2 || q.length > 2000) return c.json({ error: "invalid" }, 400);
  const id = c.get("identity");
  return c.json(await run(c, async (tx) => {
    // Zelfde regels als voor AI (zonder koppeling: alleen regels voor alle AI), zodat de test toont wat AI krijgt.
    const r = await buildContext(tx, q.trim(), MAX_CONTEXT_PAGES, await loadExposure(tx, null));
    await logDelivery(tx, id, "get_context", q.trim(), [...r.guardrails, ...r.documents, ...r.pages].map((p) => ({ id: p.id, version: p.version })), "api", r.withheld);
    return r;
  }));
});
app.route("/v1/admin", admin);
app.route("/v1/audit", audit);
app.route("/v1/deliveries", deliveries);
app.route("/v1/overview", overview);
app.route("/v1/settings", settings);
app.route("/v1/agents", agents);
app.route("/v1/ai-exposure", exposure);
app.route("/v1/govern", governAi);
app.route("/v1/links", links);
app.route("/v1/graph", graph);
app.route("/v1/library", library);
app.route("/v1/reference", reference);
