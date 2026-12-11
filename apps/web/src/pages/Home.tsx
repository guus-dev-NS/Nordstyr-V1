// Startpagina: begroeting met de context-test, vier KPI-tegels (Capture / Govern / Klaar voor AI / Deliver) met stoplichtkleur,
// en twee lijsten: wat op jou wacht en wat recent aan AI is geleverd. Alles komt uit de API, al op rechten gefilterd.
import { useState } from "react";
import { api, type Item, type Me } from "../api";
import { Card, ErrorNote, Kpi, Progress, toneCount, toneOf } from "../components/ui";
import { useApi } from "../useApi";

type Proposal = { node_id: string; title: string; version: number };
type Due = { id: string; title: string; due_at: string };
type Delivery = { id: string; at: string; client: string; query: string | null; items: unknown[] };
type Deliveries = { items: Delivery[]; scope: "own" | "organization" };
type GovOv = { items?: { total: number; ready: number } };
type DelOv = { total?: number; days?: number; no_context?: { total: number } };
type Ctx = { question: string; guardrails: Part[]; documents?: Part[]; pages: Part[]; note?: string };
type Part = { id: string; title: string; path?: string[]; owner: string | null; version: number | null; item_id?: string };

const when = (d: string) => new Date(d).toLocaleString("nl-NL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const day = (d: string) => new Date(d).toLocaleDateString("nl-NL", { day: "numeric", month: "short" });
const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Goedemorgen" : h < 18 ? "Goedemiddag" : "Goedenavond"; };
const I = ({ d }: { d: string }) => <svg className="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d={d} /></svg>;
const IC = {
  cap: "M8 2.5v3M8 10.5v3M2.5 8h3M10.5 8h3M8 6.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z",
  gov: "M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4zM5.8 8l1.5 1.5L10.5 6",
  ai: "M8 2.5l1.4 3.1 3.1 1.4-3.1 1.4L8 11.5 6.6 8.4 3.5 7l3.1-1.4z",
  del: "M3 8a5 5 0 1 1 2 4l-2.5 1 .8-2.3A5 5 0 0 1 3 8z",
};

export function Home() {
  const me = useApi<Me>("/v1/me");
  const first = (me.data?.display_name ?? "").split(" ")[0];
  return (
    <div className="home stack">
      <section className="hero">
        <h1>{greeting()}{first ? `, ${first}` : ""}</h1>
        <p className="muted">Welke goedgekeurde kennis krijgt jouw AI bij een taak? Test het hieronder.</p>
        <ContextTest />
      </section>
      <Kpis />
      <div className="grid2">
        <Waiting />
        <Recent />
      </div>
    </div>
  );
}

function ContextTest() {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Ctx | null>(null);
  const [busy, setBusy] = useState(false);
  const sug = useApi<{ items: string[] }>("/v1/context-test/suggestions");
  const [error, setError] = useState<Error | null>(null);
  async function ask(question: string) {
    if (question.trim().length < 2) return;
    setQ(question); setBusy(true); setError(null);
    try { setRes(await api<Ctx>("/v1/context-test", { method: "POST", body: { question } })); }
    catch (e) { setError(e as Error); setRes(null); } finally { setBusy(false); }
  }
  const row = (p: Part, tag?: string) => (
    <a key={`${p.id}-${p.title}`} href={tag ? `#/admin/reference/item/${p.item_id ?? p.id}` : `#/library/${p.id}`}>
      <span>{p.title} <span className="muted">· {p.path?.slice(0, -1).join(" › ") || "kennisbank"}{p.owner ? ` · ${p.owner}` : ""}</span></span>
      <span className="row">{tag && <span className="tag tag-plain">{tag}</span>}<span className="tag tag-line">{p.version === null ? "document" : `v${p.version}`}</span></span>
    </a>);
  return (
    <section className="stack ctx">
      <h2 className="visually-hidden">Test de context voor een taak</h2>
      <form className="askbar" onSubmit={(e) => { e.preventDefault(); ask(q); }}>
        <svg className="icon" width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path d="M7 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zM10.4 10.4L13.5 13.5" /></svg>
        <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Beschrijf een taak"
          placeholder="Beschrijf een taak, bijvoorbeeld: een klant meldt een beschadigd product" />
        <button className="btn btn-primary btn-sm" type="submit" disabled={busy || q.trim().length < 2}>{busy ? "Bezig…" : "Test context"}</button>
      </form>
      <div className="row chips">{(sug.data?.items ?? []).map((c) => <button key={c} className="chip" onClick={() => ask(c)}>{c}</button>)}</div>
      <ErrorNote error={error} />
      {res && (
        <Card title="Je AI zou dit krijgen">
          {res.guardrails.length + (res.documents?.length ?? 0) + res.pages.length === 0
            ? <p className="muted">{res.note ?? "Geen goedgekeurde context voor deze taak."} Je AI krijgt niets uit Nordstyr.</p>
            : <div className="list">{res.guardrails.map((p) => row(p, "richtlijnen & bronnen"))}{(res.documents ?? []).map((p) => row(p, "richtlijnen & bronnen"))}{res.pages.map((p) => row(p))}</div>}
          <p className="muted">Alleen goedgekeurde versies, alleen wat jij mag lezen. Deze test staat in het leveringslog.</p>
        </Card>)}
    </section>
  );
}

function Kpis() {
  const c = useApi<Item[]>("/v1/library/contributable-nodes");
  const p = useApi<Proposal[]>("/v1/proposals");
  const g = useApi<GovOv>("/v1/overview/govern");
  const d = useApi<DelOv>("/v1/overview/deliver");
  const items = g.data?.items;
  const pct = items && items.total ? Math.round((items.ready / items.total) * 100) : null;
  const open = p.data?.length ?? 0;
  const total = d.data?.total ?? 0;
  return (
    <div className="kpis">
      <Kpi label="Capture" icon={<I d={IC.cap} />} value={c.data?.length ?? "–"} sub="onderdelen waar jij kennis mag toevoegen" href="#/import" />
      <Kpi label="Govern" icon={<I d={IC.gov} />} value={p.data ? open : "–"} tone={p.data ? toneCount(open) : "neutral"}
        pill={p.data ? (open ? "beoordeel" : "alles bij") : undefined} sub={open === 1 ? "voorstel wacht op jou" : "voorstellen wachten op jou"} href="#/proposals" />
      <Kpi label="Klaar voor AI" icon={<I d={IC.ai} />} value={pct === null ? "–" : `${pct}%`} tone={pct === null ? "neutral" : toneOf(pct)} href="#/govern">
        {items && items.total > 0 && <Progress label="Taken gepubliceerd" done={items.ready} total={items.total} />}
      </Kpi>
      <Kpi label="Deliver" icon={<I d={IC.del} />} value={d.data?.total ?? "–"} tone={d.data && total === 0 ? "warn" : "neutral"}
        pill={d.data ? `${d.data.days ?? 7} dagen` : undefined} sub="leveringen aan AI" href="#/deliver" />
    </div>);
}

function Waiting() {
  const p = useApi<Proposal[]>("/v1/proposals");
  const d = useApi<Due[]>("/v1/review-due");
  const props = p.data ?? [], due = d.data ?? [];
  return (
    <Card title="Wacht op jou" actions={<a className="btn btn-sm btn-quiet" href="#/govern">Alles bekijken</a>}>
      <ErrorNote error={p.error ?? d.error} />
      {p.data && d.data && props.length + due.length === 0 ? <p className="muted">Niets dat op jou wacht.</p> : (
        <div className="list att">
          {due.slice(0, 3).map((x) => <div className="ci tone-bad" data-flag="Verlopen" key={`r${x.id}`}>
            <span>Review verlopen: {x.title}<span className="muted">sinds {day(x.due_at)}</span></span>
            <a className="btn btn-sm btn-secondary" href={`#/library/${x.id}`}>Open</a></div>)}
          {props.slice(0, 4).map((x) => <div className="ci tone-warn" data-flag="Nieuw" key={`p${x.node_id}${x.version}`}>
            <span>{x.title}<span className="muted">nieuw voorstel, versie {x.version}</span></span>
            <a className="btn btn-sm btn-primary" href={`#/proposals/${x.node_id}/${x.version}`}>Beoordeel</a></div>)}
        </div>)}
    </Card>);
}

function Recent() {
  const d = useApi<Deliveries>("/v1/deliveries?limit=5");
  const rows = d.data?.items ?? [];
  return (
    <Card title={d.data?.scope === "own" ? "Recent aan jouw AI geleverd" : "Recent aan AI geleverd"}
      actions={<a className="btn btn-sm btn-quiet" href="#/deliveries">Leveringslog</a>}>
      <ErrorNote error={d.error} />
      {d.data && rows.length === 0 ? <p className="muted">Nog niets geleverd. <a href="#/connect">Koppel een AI</a>.</p> : (
        <div className="list att">
          {rows.slice(0, 5).map((r) => <div className={`ci ${r.items.length ? "tone-ok" : "tone-bad"}`} key={r.id}>
            <span>{r.query ?? "Pagina opgehaald"}<span className="muted">{when(r.at)}{r.items.length ? "" : " · geen context"}</span></span>
            <span className="tag tag-plain">{r.client}</span></div>)}
        </div>)}
    </Card>);
}
