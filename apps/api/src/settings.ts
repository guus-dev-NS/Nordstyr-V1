// Tenantinstellingen (recht tenant.settings): nu de keuze van het taalmodel voor documentimport.
// De klant kiest uit de aanbieders waarvoor NordStyr een adapter én sleutel heeft; de database dwingt het recht af.
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Identity } from "./auth.js";
import { withContext, type Tx } from "./db.js";
import { PROVIDERS, resolveModel, type ModelConfig } from "./capture/model.js";

type Env = { Variables: { identity: Identity } };
export const settings = new Hono<Env>();
const run = <T>(c: Context<Env>, fn: (tx: Tx) => Promise<T>) =>
  withContext(c.get("identity").tenantId, c.get("identity").userId, fn);

settings.use("*", async (c, next) => {
  const [{ ok }] = await run(c, (tx) => tx`select app.has_permission('tenant.settings') as ok`);
  if (!ok) return c.json({ error: "not_found" }, 404);
  await next();
});

// Beschikbaar = adapter bestaat en de sleutels staan in de omgeving (getest met een voorbeeldmodel).
const providers = () => Object.entries(PROVIDERS).map(([id, p]) => ({
  id, label: p.label, default_model: p.defaultModel, models: p.models ?? [], secrets: p.secrets, missing: p.secrets.filter((k) => !process.env[k]), available: p.create(p.defaultModel || "model", process.env, fetch) !== null }));

settings.get("/ai-model", async (c) => {
  const cfg = await run(c, async (tx) => (await tx`select settings->'extraction' as cfg from app.tenants where id = app.current_tenant()`)[0].cfg) as ModelConfig;
  return c.json({ current: cfg ?? null, active: resolveModel(cfg)?.name ?? null, providers: providers() });
});

settings.put("/ai-model", async (c) => {
  const b = z.object({ provider: z.string().nullable(), model: z.string().trim().max(100).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const { provider, model } = b.data;
  if (provider !== null && provider !== "none" && !providers().find((p) => p.id === provider && p.available))
    return c.json({ error: "unavailable" }, 400);
  const saved = await run(c, async (tx) => (await tx`select app.set_extraction_model(${provider}, ${model ?? null}) as cfg`)[0].cfg);
  return c.json({ current: saved, active: resolveModel(saved as ModelConfig)?.name ?? null });
});

// AI-limieten: stand van vandaag en de limiet per gebruiker (binnen het maximum dat team NordStyr toestaat).
settings.get("/ai-limits", async (c) => c.json(await run(c, async (tx) => (await tx`select app.ai_usage() as u`)[0].u)));
settings.put("/ai-limits", async (c) => {
  const b = z.object({ user_limit: z.number().int().min(0).nullable() }).safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "invalid" }, 400);
  await run(c, (tx) => tx`select app.set_ai_user_limit(${b.data.user_limit})`);
  return c.json(await run(c, async (tx) => (await tx`select app.ai_usage() as u`)[0].u));
});
