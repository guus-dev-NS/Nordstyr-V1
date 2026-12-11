// Quota en log rond elke taalmodelaanroep, ongeacht aanbieder. Eén plek: wie een model aanroept, krijgt het via guardModel.
// Reserveren gebeurt vóór de aanroep (app.ai_reserve, eigen transactie), afronden erna. Bij een fout in het log
// wordt er niet aangeroepen: liever geen AI dan ongelogd en ongelimiteerd gebruik. Nooit inhoud of sleutels in het log.
import { withContext } from "../db.js";
import type { ExtractionModel } from "./model.js";

export class QuotaError extends Error {
  constructor(readonly reason: "tenant_limit" | "user_limit", readonly limit: number, readonly used: number) { super(reason); }
  get message_nl() {
    return this.reason === "tenant_limit"
      ? `Het dagelijkse AI-limiet van jullie organisatie (${this.limit} aanroepen) is bereikt. Probeer het morgen opnieuw of vraag NordStyr om het plafond te verhogen.`
      : `Je hebt je dagelijkse AI-limiet bereikt (${this.limit} aanroepen). Probeer het morgen opnieuw of vraag je beheerder om het limiet te verhogen.`;
  }
}

type Ctx = { tenantId: string; userId: string };
const size = (x: unknown) => JSON.stringify(x ?? null).length;

export function guardModel(model: ExtractionModel, ctx: Ctx): ExtractionModel {
  const run = async <T>(route: string, text: string, call: () => Promise<T>): Promise<T> => {
    const r = await withContext(ctx.tenantId, ctx.userId, async (tx) => (await tx`select app.ai_reserve(${route}, ${model.provider ?? model.name},
      ${model.modelId ?? null}, ${text.length}) as r`)[0].r) as { ok: boolean; id?: number; reason?: QuotaError["reason"]; limit?: number; used?: number };
    if (!r.ok) throw new QuotaError(r.reason!, r.limit!, r.used!);
    const finish = (ok: boolean, out?: number) => withContext(ctx.tenantId, ctx.userId, (tx) =>
      tx`select app.ai_finish(${r.id!}, ${ok}, ${out ?? null})`).catch((e) => console.error("ai_finish mislukt:", (e as Error).message));
    try {
      const out = await call();
      await finish(true, size(out));
      return out;
    } catch (e) {
      await finish(false);
      throw e;
    }
  };
  return {
    name: model.name, provider: model.provider, modelId: model.modelId,
    extract: (md, file) => run("import.page", md, () => model.extract(md, file)),
    extractProcess: (md, file, levels) => run("import.tree", md, () => model.extractProcess(md, file, levels)),
    analyze: (input) => run("govern.analyze", input, () => model.analyze(input)),
  };
}

export const quotaResponse = (e: QuotaError) => ({ error: "ai_limit", reason: e.reason, limit: e.limit, used: e.used, message: e.message_nl });
