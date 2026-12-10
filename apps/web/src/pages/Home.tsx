// Startpagina "in één oogopslag": test de context voor een taak, en per pijler (Capture / Govern / Deliver) een tegel
// met echte gegevens. Alles komt uit de API en is al op rechten gefilterd (alleen wat de gebruiker mag zien).
import { useState, type ReactNode } from "react";
import { api, type Item } from "../api";
import { Card, ErrorNote } from "../components/ui";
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
      <span>{p.title} <span className="muted">· {p.path?.slice(0, -1).join(" › ") || "bibliotheek"}{p.owner ? ` · ${p.owner}` : ""}</span></span>
      <span className="row">{tag && <span className="tag tag-plain">{tag}</span>}<span className="tag tag-line">v{p.version}</span></span>
    </a>);
  return (
    <section className="stack">
      <h1>Test de context voor een taak</h1>
      <p className="muted">Zie welke goedgekeurde context jouw AI krijgt voor een taak, met jouw rechten. Je AI schrijft zelf het antwoord.</p>
      <form className="row" onSubmit={(e) => { e.preventDefault(); ask(q); }}>
        <input className="input grow" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Beschrijf een taak"
          placeholder="Beschrijf een taak, bijvoorbeeld: een klant meldt een beschadigd product" />
        <button className="btn btn-primary" type="submit" disabled={busy || q.trim().length < 2}>{busy ? "Bezig…" : "Test context"}</button>
      </form>
      <div className="row">{CHIPS.map((c) => <button key={c} className="btn btn-sm btn-quiet" onClick={() => ask(c)}>{c}</button>)}</div>
      <ErrorNote error={error} />
      {res && (
        <Card title="Je AI zou dit krijgen">
          {res.guardrails.length + res.pages.length === 0
            ? <p className="muted">{res.note ?? "Geen goedgekeurde context voor deze taak."} Je AI krijgt niets uit NordStyr.</p>
            : <div className="list">{res.guardrails.map((p) => row(p, "referentiedata"))}{res.pages.map((p) => row(p))}</div>}
          <p className="muted">Alleen goedgekeurde versies, alleen wat jij mag lezen. Deze test staat in het leveringslog.</p>
        </Card>)}
    </section>
  );
}

function Tile({ pillar, title, count, link, linkLabel, children }:
  { pillar: string; title: string; count: ReactNode; link: string; linkLabel: string; children?: ReactNode }) {
  return (
    <section className="card tile">
      <span className="label">{pillar}</span>
      <div className="tile-n">{count}</div>
      <div>{title}</div>
      {children}
      <a className="btn btn-sm btn-quiet" href={link}>{linkLabel}</a>
    </section>);
}

function CaptureTile() {
  const t = useApi<Item[]>("/v1/library/contributable-nodes");
  return <Tile pillar="Capture" title="plekken waar jij kennis kunt toevoegen" count={t.data?.length ?? "–"}
    link="#/capture" linkLabel="Kennis vastleggen"><ErrorNote error={t.error} />
    <span className="muted">Importeer een document of schrijf zelf; de eigenaar beoordeelt het.</span></Tile>;
}

function GovernTile() {
  const p = useApi<Proposal[]>("/v1/library/proposals");
  const d = useApi<Due[]>("/v1/library/review-due");
  const open = p.data?.length ?? 0, due = d.data?.length ?? 0;
  return <Tile pillar="Govern" title={open === 1 ? "voorstel wacht op jou" : "voorstellen wachten op jou"} count={p.data ? open : "–"}
    link="#/proposals" linkLabel="Voorstellen beoordelen"><ErrorNote error={p.error ?? d.error} />
    <div className="list">
      {p.data?.slice(0, 3).map((x) => <a key={x.node_id} href={`#/proposals/${x.node_id}/${x.version}`}><span>{x.title}</span></a>)}
      {due > 0 && <a href="#/library"><span>{due} {due === 1 ? "pagina" : "pagina's"} toe aan review</span>
        <span className="tag tag-revise">{d.data?.[0]?.title}</span></a>}
      {p.data && open === 0 && due === 0 && <span className="muted">Niets dat op jou wacht.</span>}
    </div></Tile>;
}

function DeliverTile() {
  const d = useApi<Deliveries>("/v1/deliveries?limit=5");
  const rows = d.data?.items ?? [];
  return <Tile pillar="Deliver" title={d.data?.scope === "organization" ? "recente leveringen aan AI" : "recente leveringen aan jouw AI"}
    count={d.data ? rows.length : "–"} link="#/deliveries" linkLabel="Leveringslog"><ErrorNote error={d.error} />
    <div className="list">
      {rows.slice(0, 3).map((r) => <a key={r.id} href="#/deliveries"><span>{r.query ?? "Pagina opgehaald"}
        <span className="muted"> · {r.client} · {when(r.at)}</span></span></a>)}
      {d.data && rows.length === 0 && <span className="muted">Nog niets geleverd. <a href="#/connect">Koppel een AI</a>.</span>}
    </div></Tile>;
}
