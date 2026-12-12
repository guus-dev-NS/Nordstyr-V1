// Platform > Demo: demotenants aanmaken, een demopakket (tools/demo-gen, format 1) laden in stappen, terug naar
// beginstand en wissen. Alleen team NordStyr; elke databasefunctie weigert bovendien alles wat geen demotenant is.
// Laden in stappen: PUT pack zet klaar, daarna roept de UI POST step herhaald (sequentieel) aan tot ready/failed.
// Zo blijft elke Edge-aanroep klein; een afgebroken laadactie gaat gewoon verder (vaste ids, idempotent).
import type { Hono } from "hono";
import { z } from "zod";
import { fileStore } from "./capture/store.js";
import type { Tx } from "./db.js";

type AsPlatform = <T>(authUserId: string, fn: (tx: Tx) => Promise<T>) => Promise<T | null>;
type Env = { Variables: { authUserId: string } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUCKETS = ["imports", "reference"];   // tenantbestanden onder <tenant-id>/

/** Postgres-fout van een demofunctie naar HTTP: geen demotenant/verkeerde naam = 404, al gevuld = 409. */
function demoError(e: unknown): { status: 404 | 409 | 400; body: { error: string; message?: string } } | null {
  const { code, hint, message } = e as { code?: string; hint?: string; message?: string };
  if (code === "42501") return { status: 404, body: { error: "not_found" } };
  if (code === "55000") return { status: 409, body: { error: "conflict", message: hint === "user" ? message : undefined } };
  if (code === "22023" && hint === "user") return { status: 400, body: { error: "invalid", message } };
  return null;
}

const Pack = z.object({ pack: z.string().min(1).max(50), version: z.int().positive(), format: z.literal(1) }).loose();

export function registerDemo(platform: Hono<Env>, asPlatform: AsPlatform) {
  platform.use("/platform/demo/:id/*", async (c, next) => {
    const id = c.req.param("id") ?? "";
    if (id !== "events" && !UUID.test(id)) return c.json({ error: "not_found" }, 404);   // /* matcht ook zonder rest
    await next();
  });

  const run = async <T>(c: { get: (k: "authUserId") => string; json: (b: unknown, s?: number) => Response },
                        fn: (tx: Tx, actor: string) => Promise<T>, status = 200) => {
    const actor = c.get("authUserId");
    try {
      const r = await asPlatform(actor, (tx) => fn(tx, actor));
      return r === null || r === undefined ? c.json({ error: "not_found" }, 404) : c.json(r, status);
    } catch (e) {
      const m = demoError(e);
      if (m) return c.json(m.body, m.status);
      throw e;
    }
  };

  platform.get("/platform/demo", (c) =>
    run(c, (tx, actor) => tx`select * from app.platform_demo_list(${actor})`));

  platform.get("/platform/demo/events", (c) => {
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 500);
    return run(c, (tx) => tx`select * from app.platform_demo_events(${limit})`);
  });

  platform.post("/platform/demo", async (c) => {
    const body = z.object({ name: z.string().trim().min(1).max(200), adminEmail: z.email(), adminName: z.string().max(200).optional() })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid", issues: body.error.issues }, 400);
    const b = body.data;
    return run(c, async (tx, actor) => {
      const [{ id }] = await tx`select app.platform_demo_create(${actor}, ${b.name}, ${b.adminEmail}, ${b.adminName ?? null}) as id`;
      return { id };
    }, 201);
  });

  platform.get("/platform/demo/:id", (c) =>
    run(c, async (tx, actor) => (await tx`select app.platform_demo_status(${actor}, ${c.req.param("id")}) as s`)[0].s));

  // Pakket klaarzetten. Groot (set 1 ~4 MB): de database zet het in één keer om naar staging-rijen.
  platform.put("/platform/demo/:id/pack", async (c) => {
    const raw = await c.req.text();
    let pack: unknown;
    try { pack = JSON.parse(raw); } catch { return c.json({ error: "invalid", message: "Geen geldig JSON-pakket." }, 400); }
    const p = Pack.safeParse(pack);
    if (!p.success) return c.json({ error: "invalid", message: "Onbekend pakketformaat (verwacht format 1 met pack en version)." }, 400);
    return run(c, async (tx, actor) =>
      (await tx`select app.platform_demo_stage(${actor}, ${c.req.param("id")}, ${raw}::text::jsonb) as s`)[0].s);
  });

  platform.post("/platform/demo/:id/step", async (c) => {
    const body = z.object({ rows: z.int().min(1).max(5000).optional() }).safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: "invalid" }, 400);
    return run(c, async (tx, actor) =>
      (await tx`select app.platform_demo_step(${actor}, ${c.req.param("id")}, ${body.data.rows ?? 500}) as s`)[0].s);
  });

  const Confirm = z.object({ confirmName: z.string().min(1).max(200) });

  // Terug naar beginstand: reset + hetzelfde pakket opnieuw klaarzetten; daarna weer stappen.
  platform.post("/platform/demo/:id/restore", async (c) => {
    const body = Confirm.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid" }, 400);
    const res = await run(c, async (tx, actor) =>
      (await tx`select app.platform_demo_restore(${actor}, ${c.req.param("id")}, ${body.data.confirmName}) as s`)[0].s);
    if (res.status === 200) await wipeFiles(c.req.param("id"));
    return res;
  });

  // Wissen: hele demotenant leeg (zelfde id, oudste Tenantbeheerder blijft) en bestanden onder <tenant-id>/.
  platform.post("/platform/demo/:id/reset", async (c) => {
    const body = Confirm.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid" }, 400);
    const id = c.req.param("id");
    const res = await run(c, async (tx, actor) => {
      const [{ n }] = await tx`select app.platform_demo_reset(${actor}, ${id}, ${body.data.confirmName}) as n`;
      return { rows_deleted: Number(n) };
    });
    if (res.status !== 200) return res;
    return c.json({ ...(await res.json() as object), files_deleted: await wipeFiles(id) });
  });
}

/** Bestanden van de tenant wissen ná de databasereset (best effort: null = opslag niet bereikbaar of niet ingesteld). */
async function wipeFiles(tenantId: string): Promise<number | null> {
  let total = 0;
  for (const bucket of BUCKETS) {
    const store = fileStore(process.env, bucket);
    if (!store) return null;
    try { total += await store.removeTenant(tenantId); } catch (e) { console.error("demo reset opslag", bucket, e); return null; }
  }
  return total;
}
