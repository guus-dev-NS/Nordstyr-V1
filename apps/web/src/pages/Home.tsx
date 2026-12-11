// Startpagina "in één oogopslag": test de context voor een taak, en per pijler (Capture / Govern / Deliver) een tegel
// met echte gegevens. Alles komt uit de API en is al op rechten gefilterd (alleen wat de gebruiker mag zien).
import { useState, type ReactNode } from "react";
import { api, type Item } from "../api";
import { Card, ErrorNote, Progress, type Tone } from "../components/ui";
import { useApi } from "../useApi";

type Proposal = { node_id: string; title: string; version: number };
type Due = { id: string; title: string; due_at: string };
type Delivery = { id: string; at: string; client: string; query: string | null; items: unknown[] };
type Deliveries = { items: Delivery[]; scope: "own" | "organization" };
type Ctx = { question: string; guardrails: Part[]; pages: Part[]; note?: string };
type Part = { id: string; title: string; path?: string[]; owner: string | null; version: number | null };

const CHIPS = ["Hoe handelen we een klacht af?", "Wat regelen we voor een nieuwe collega start?", "Welke regels gelden voor onze merkuitingen?"];
const when = (d: string) => new Date(d).toLocaleString("nl-NL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function Home() {
  return (
    <div className="home stack">
      <ContextTest />
      <h2 className="home-sub">In één oogopslag</h2>
      <div className="glance">
        <CaptureTile /><GovernTile /><DeliverTile />
      </div>
    </div>
  );
}

function ContextTest() {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Ctx | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  async function ask(question: string) {
    if (question.trim().length < 2) return;
    setQ(question); setBusy(true); setError(null);
    try { setRes(await api<Ctx>("/v1/context-test", { method: "POST", body: { question } })); }
    catch (e) { setError(e as Error); setRes(null); } finally { setBusy(false); }
  }
  const row = (p: Part, tag?: string) => (
    <a key={p.id} href={tag ? `#/admin/reference/item/${p.id}` : `#/library/${p.id}`}>
      <span>{p.title} <span className="muted">· {p.path?.slice(0, -1).join(" › ") || "kennisbank"}{p.owner ? ` · ${p.owner}` : ""}</span></span>
      <span className="row">{tag && <span className="tag tag-plain">{tag}</span>}<span className="tag tag-line">v{p.version}</span></span>
    </a>);
  return (
    <section className="card stack ctx">
      <h2>Test de context voor een taak</h2>
      <p className="muted">Zie welke goedgekeurde context jouw AI krijgt, met jouw rechten.</p>
      <form className="row ctx-form" onSubmit={(e) => { e.preventDefault(); ask(q); }}>
        <input className="input grow" style={{ height: 36 }} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Beschrijf een taak"
          placeholder="Bijvoorbeeld: een klant meldt een beschadigd product" />
        <button className="btn btn-primary btn-sm" type="submit" disabled={busy || q.trim().length < 2}>{busy ? "Bezig…" : "Test context"}</button>
      </form>
      <div className="row chips"><span className="muted">Probeer:</span>{CHIPS.map((c) => <button key={c} className="chip" onClick={() => ask(c)}>{c}</button>)}</div>
      <ErrorNote error={error} />
      {res && (
        <Card title="Je AI zou dit krijgen">
          {res.guardrails.length + res.pages.length === 0
            ? <p className="muted">{res.note ?? "Geen goedgekeurde context voor deze taak."} Je AI krijgt niets uit NordStyr.</p>
            : <div className="list">{res.guardrails.map((p) => row(p, "richtlijnen & bronnen"))}{res.pages.map((p) => row(p))}</div>}
          <p className="muted">Alleen goedgekeurde versies, alleen wat jij mag lezen. Deze test staat in het leveringslog.</p>
        </Card>)}
    </section>
  );
}

function Tile({ pillar, title, count, tone, pill, link, linkLabel, children }:
  { pillar: string; title: string; count: ReactNode; tone: Tone; pill?: string; link: string; linkLabel: string; children?: ReactNode }) {
  return (
    <section className={`card tile kpi tone-${tone}`}>
      <span className="kpi-top"><span>{pillar}</span>{pill && <span className="pill">{pill}</span>}</span>
      <div className="tile-n">{count}</div>
      <div>{title}</div>
      {children}
      <a className="btn btn-sm btn-secondary" href={link}>{linkLabel}</a>
    </section>);
}

function CaptureTile() {
  const t = useApi<Item[]>("/v1/library/contributable-nodes");
  return <Tile pillar="Capture" title="onderdelen waar jij kennis mag toevoegen" count={t.data?.length ?? "–"} tone="info"
    link="#/import" linkLabel="Kennis vastleggen"><ErrorNote error={t.error} />
    <span className="muted">Importeer een document of schrijf zelf; de eigenaar beoordeelt het.</span></Tile>;
}

type GovOv = { items?: { total: number; ready: number } };

function GovernTile() {
  const p = useApi<Proposal[]>("/v1/proposals");
  const d = useApi<Due[]>("/v1/review-due");
  const g = useApi<GovOv>("/v1/overview/govern");
  const open = p.data?.length ?? 0, due = d.data?.length ?? 0;
  const items = g.data?.items;
  const tone: Tone = due > 0 ? "bad" : open > 0 ? "warn" : "ok";
  return <Tile pillar="Govern" title={open === 1 ? "voorstel wacht op jou" : "voorstellen wachten op jou"} count={p.data ? open : "–"} tone={tone}
    pill={due > 0 ? `${due} review verlopen` : open > 0 ? "actie nodig" : "alles bij"} link="#/proposals" linkLabel="Voorstellen beoordelen">
    <ErrorNote error={p.error ?? d.error} />
    {items && items.total > 0 && <Progress label="Klaar voor AI" href="#/govern" done={items.ready} total={items.total} note="taken gepubliceerd" />}
    <div className="list">
      {p.data?.slice(0, 3).map((x) => <a key={x.node_id} href={`#/proposals/${x.node_id}/${x.version}`}><span>{x.title}</span></a>)}
      {due > 0 && <a href="#/govern/review"><span>{due} {due === 1 ? "pagina" : "pagina's"} toe aan review</span>
        <span className="tag tag-revise">{d.data?.[0]?.title}</span></a>}
    </div>
    {p.data && open === 0 && due === 0 && <span className="muted">Niets dat op jou wacht.</span>}</Tile>;
}

function DeliverTile() {
  const d = useApi<Deliveries>("/v1/deliveries?limit=5");
  const rows = d.data?.items ?? [];
  return <Tile pillar="Deliver" title={d.data?.scope === "organization" ? "recente leveringen aan AI" : "recente leveringen aan jouw AI"}
    count={d.data ? rows.length : "–"} tone={d.data && rows.length === 0 ? "warn" : "info"} pill={d.data && rows.length === 0 ? "nog niets geleverd" : undefined} link="#/deliveries" linkLabel="Leveringslog"><ErrorNote error={d.error} />
    <div className="list">
      {rows.slice(0, 3).map((r) => <a key={r.id} href="#/deliveries"><span>{r.query ?? "Pagina opgehaald"}
        <span className="muted"> · {r.client} · {when(r.at)}</span></span></a>)}
    </div>
    {d.data && rows.length === 0 && <span className="muted">Nog niets geleverd. <a href="#/connect">Koppel een AI</a>.</span>}</Tile>;
}
