// Tenantinstellingen (recht tenant.settings): de keuze van het taalmodel per functie (documentimport, govern).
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

// Modelkeuze per functie: import (documentimport) en govern (AI-voorstellen, later). Import blijft in settings.extraction.
const FUNCTIONS = ["import", "govern"] as const;
type Fn = (typeof FUNCTIONS)[number];
const view = (cfg: ModelConfig) => ({ current: cfg ?? null, active: resolveModel(cfg)?.name ?? null });

settings.get("/ai-model", async (c) => {
  const r = await run(c, async (tx) => (await tx`select settings->'extraction' as imp, settings#>'{ai_models,govern}' as gov from app.tenants where id = app.current_tenant()`)[0]);
  const functions = { import: view(r.imp as ModelConfig), govern: view(r.gov as ModelConfig) };
  return c.json({ ...functions.import, functions, providers: providers() });
});

settings.put("/ai-model", async (c) => {
  const b = z.object({ function: z.enum(FUNCTIONS).default("import"), provider: z.string().nullable(), model: z.string().trim().max(100).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "invalid" }, 400);
  const { provider, model } = b.data;
  const fn: Fn = b.data.function;
  if (provider !== null && provider !== "none" && !providers().find((p) => p.id === provider && p.available))
    return c.json({ error: "unavailable" }, 400);
  const saved = await run(c, async (tx) => (fn === "import"
    ? await tx`select app.set_extraction_model(${provider}, ${model ?? null}) as cfg`
    : await tx`select app.set_ai_function_model(${fn}, ${provider}, ${model ?? null}) as cfg`)[0].cfg);
  return c.json(view(saved as ModelConfig));
});

// AI-limieten: stand van vandaag en de limiet per gebruiker (binnen het maximum dat team NordStyr toestaat).
settings.get("/ai-limits", async (c) => c.json(await run(c, async (tx) => (await tx`select app.ai_usage() as u`)[0].u)));
settings.put("/ai-limits", async (c) => {
  const b = z.object({ user_limit: z.number().int().min(0).nullable() }).safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "invalid" }, 400);
  await run(c, (tx) => tx`select app.set_ai_user_limit(${b.data.user_limit})`);
  return c.json(await run(c, async (tx) => (await tx`select app.ai_usage() as u`)[0].u));
});
