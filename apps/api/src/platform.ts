// Platformbeheer voor team NordStyr: tenants aanmaken, modules schakelen, plan/limieten, pauzeren,
// exporteren en wissen. Klanten (ook tenantbeheerders) kunnen hier niet bij: token-claim platform_admin
// én app.platform_admins in de database; queries draaien als rol nordstyr_platform.
import { Hono } from "hono";
import { z } from "zod";
import { verifyPlatformToken } from "./auth.js";
import { sql, type Tx } from "./db.js";
import { pgStatus } from "./errors.js";
import { registerDemo } from "./platform_demo.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Draait fn als nordstyr_platform, alleen als de token-gebruiker in app.platform_admins staat. */
function asPlatform<T>(authUserId: string, fn: (tx: Tx) => Promise<T>): Promise<T | null> {
  return sql.begin(async (tx) => {
    await tx`set local role nordstyr_platform`;
    const [{ ok }] = await tx`select app.is_platform_admin(${authUserId}) as ok`;
    return ok ? fn(tx) : null;
  }) as Promise<T | null>;
}

type Env = { Variables: { authUserId: string } };
export const platform = new Hono<Env>();

platform.use("/platform/*", async (c, next) => {
  const token = c.req.header("authorization")?.replace(/^Bearer /i, "");
  const id = token ? await verifyPlatformToken(token) : null;
  if (!id) return c.json({ error: "not_found" }, 404);   // bestaan van platform-API lekt niet
  c.set("authUserId", id.authUserId);
  await next();
});

platform.use("/platform/tenants/:id/*", async (c, next) => {
  if (!UUID.test(c.req.param("id") ?? "")) return c.json({ error: "not_found" }, 404);
  await next();
});

const reply = <T>(c: { json: (b: unknown, s?: 200 | 201 | 404) => Response }, r: T | null, status: 200 | 201 = 200) =>
  r === null ? c.json({ error: "not_found" }, 404) : c.json(r, status);

platform.get("/platform/tenants", async (c) =>
  reply(c, await asPlatform(c.get("authUserId"), (tx) => tx`select * from app.platform_list_tenants()`)));

platform.get("/platform/modules", async (c) =>
  reply(c, await asPlatform(c.get("authUserId"), (tx) => tx`select * from app.platform_list_modules()`)));

const NewTenant = z.object({
  name: z.string().min(1).max(200),
  adminEmail: z.email(),
  adminName: z.string().max(200).optional(),
  idpType: z.enum(["entra", "google", "saml"]).optional(),
  idpRef: z.string().min(1).max(200).optional(),
}).refine((v) => !v.idpType === !v.idpRef, "idpType en idpRef horen bij elkaar");

platform.post("/platform/tenants", async (c) => {
  const body = NewTenant.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid", issues: body.error.issues }, 400);
  const b = body.data;
  return reply(c, await asPlatform(c.get("authUserId"), async (tx) => {
    const [{ id }] = await tx`select app.create_tenant(${b.name}, ${b.adminEmail}, ${b.adminName ?? null},
      ${b.idpType ?? null}, ${b.idpRef ?? null}) as id`;
    return { id };
  }), 201);
});

platform.put("/platform/tenants/:id/modules/:code", async (c) => {
  const body = z.object({ enabled: z.boolean(), config: z.record(z.string(), z.unknown()).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await asPlatform(c.get("authUserId"), async (tx) => {
    await tx`select app.platform_set_module(${c.req.param("id")}, ${c.req.param("code")}, ${body.data.enabled},
      ${body.data.config ? tx.json(body.data.config as never) : null})`;
    return { ok: true };
  }));
});

// Inlogkoppeling toevoegen (bijv. Entra-tenant-ID van de klant); zet de bijbehorende SSO-module aan.
platform.post("/platform/tenants/:id/identity-providers", async (c) => {
  const body = z.object({ kind: z.enum(["entra", "google", "saml"]), ref: z.string().trim().min(1).max(200) })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await asPlatform(c.get("authUserId"), async (tx) => {
    await tx`select app.platform_add_identity_provider(${c.req.param("id")}, ${body.data.kind}, ${body.data.ref})`;
    return { ok: true };
  }), 201);
});

platform.put("/platform/tenants/:id/plan", async (c) => {
  const body = z.object({ plan: z.enum(["pilot", "standard", "enterprise"]), limits: z.object({ max_users: z.int().positive().optional() }).default({}) })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await asPlatform(c.get("authUserId"), async (tx) => {
    await tx`select app.platform_set_plan(${c.req.param("id")}, ${body.data.plan}, ${tx.json(body.data.limits as never)})`;
    return { ok: true };
  }));
});

platform.put("/platform/tenants/:id/status", async (c) => {
  const body = z.object({ status: z.enum(["active", "suspended"]) }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await asPlatform(c.get("authUserId"), async (tx) => {
    await tx`select app.platform_set_status(${c.req.param("id")}, ${body.data.status})`;
    return { ok: true };
  }));
});

// AI: gebruik per tenant (alleen aantallen) en plafonds. Standaard 50/dag per tenant, 20/dag per gebruiker.
platform.get("/platform/ai", async (c) =>
  reply(c, await asPlatform(c.get("authUserId"), (tx) => tx`select * from app.platform_ai_overview()`)));

platform.put("/platform/tenants/:id/ai-limits", async (c) => {
  const body = z.object({ daily_tenant: z.int().min(0).max(100000), daily_user_max: z.int().min(0).max(100000) })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await asPlatform(c.get("authUserId"), async (tx) => {
    await tx`select app.platform_set_ai_limits(${c.req.param("id")}, ${body.data.daily_tenant}, ${body.data.daily_user_max})`;
    return { ok: true };
  }));
});

// Verzoeklimiet per minuut (alle API- en MCP-routes): per gebruiker en per tenant. Standaard 180 en 1200.
platform.put("/platform/tenants/:id/rate-limits", async (c) => {
  const body = z.object({ per_user_min: z.int().min(1).max(100000), per_tenant_min: z.int().min(1).max(1000000) })
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await asPlatform(c.get("authUserId"), async (tx) => {
    await tx`select app.platform_set_rate_limits(${c.req.param("id")}, ${body.data.per_user_min}, ${body.data.per_tenant_min})`;
    return { ok: true };
  }));
});

platform.get("/platform/tenants/:id/export", async (c) =>
  reply(c, await asPlatform(c.get("authUserId"), async (tx) =>
    (await tx`select app.platform_export_tenant(${c.req.param("id")}) as e`)[0].e)));

platform.delete("/platform/tenants/:id", async (c) => {
  const body = z.object({ confirmName: z.string().min(1) }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid" }, 400);
  return reply(c, await asPlatform(c.get("authUserId"), async (tx) => {
    await tx`select app.platform_delete_tenant(${c.req.param("id")}, ${body.data.confirmName})`;
    return { ok: true };
  }));
});

// Demotenants: aanmaken, pakket laden in stappen, beginstand, wissen (platform_demo.ts).
registerDemo(platform, asPlatform);

platform.onError((e, c) => {
  const mapped = pgStatus(e);   // bijv. 409 als een IdP al bij een andere tenant hoort
  if (mapped) return c.json(mapped.body, mapped.status);
  console.error(e);
  return c.json({ error: "internal" }, 500);
});
