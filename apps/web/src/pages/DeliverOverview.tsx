// Overzicht Deliver: wat gaat er naar AI en waar faalt het? Geteld per AI-toepassing, nooit per persoon.
// Alles komt uit één lees-endpoint dat al op rechten gefilterd is (gewone gebruikers zien alleen eigen leveringen).
import { Card, ErrorNote } from "../components/ui";
import { useApi } from "../useApi";

type Ov = {
  days: number; scope: "own" | "organization"; total: number;
  clients: { client: string; n: number }[];
  no_context: { total: number; items: { query: string; client: string; n: number }[] };
  top_pages: { id: string; title: string; deliveries: number }[];
  open_proposals: { id: string; title: string; version: number; deliveries: number }[];
};

function Bars({ rows }: { rows: { key: string; label: string; n: number; href?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <div className="bars">
      {rows.map((r) => (
        <div className="bar" key={r.key}>
          {r.href ? <a href={r.href}>{r.label}</a> : <span>{r.label}</span>}
          <span className="bar-track" aria-hidden="true"><span className="bar-fill" style={{ width: `${(r.n / max) * 100}%` }} /></span>
          <span className="bar-n">{r.n}</span>
        </div>))}
    </div>);
}

const Kpi = ({ label, n, sub, warn, href }: { label: string; n: number; sub: string; warn?: boolean; href?: string }) => {
  const body = <><span className="label">{label}</span><div className="tile-n">{n}</div><span className="muted">{sub}</span></>;
  return href ? <a className={`card tile kpi${warn ? " warn" : ""}`} href={href}>{body}</a> : <section className={`card tile kpi${warn ? " warn" : ""}`}>{body}</section>;
};

export function DeliverOverview() {
  const o = useApi<Ov>("/v1/overview/deliver");
  const d = o.data;
  const attention = d ? d.no_context.items.length + d.open_proposals.length : 0;
  return (
    <div className="stack">
      <div className="head">
        <div><h1>Deliver</h1>
          <p className="muted">Wat gaat er naar AI en waar faalt het? Laatste {d?.days ?? 7} dagen{d?.scope === "own" ? ", alleen jouw leveringen" : ""}, geteld per AI-toepassing.</p></div>
        <span className="row"><a className="btn btn-secondary" href="#/deliveries">Leveringslog</a><a className="btn btn-primary" href="#/connect">AI koppelen</a></span>
      </div>
      <ErrorNote error={o.error} />
      {d && <>
        <div className="kpis">
          <Kpi label="Leveringen" n={d.total} sub="aan AI geleverd" href="#/deliveries" />
          <Kpi label="AI-toepassingen" n={d.clients.length} sub="die context ophaalden" href="#/connect" />
          <Kpi label="Zonder context" n={d.no_context.total} sub="vragen met leeg resultaat" warn={d.no_context.total > 0} href="#/deliveries" />
          <Kpi label="Open voorstel geraakt" n={d.open_proposals.length} sub="geleverde pagina's met wijziging op komst" warn={d.open_proposals.length > 0} href="#/proposals" />
        </div>
        <div className="grid2">
          <div className="stack">
            <Card title="Per AI-toepassing">
              {d.clients.length === 0
                ? <p className="muted">Nog niets geleverd. <a href="#/connect">Koppel een AI</a>.</p>
                : <Bars rows={d.clients.map((c) => ({ key: c.client, label: c.client, n: c.n }))} />}
            </Card>
            <Card title="Meest geleverde pagina's">
              {d.top_pages.length === 0 ? <p className="muted">Nog geen pagina's geleverd.</p>
                : <Bars rows={d.top_pages.map((p) => ({ key: p.id, label: p.title, n: p.deliveries, href: `#/library/${p.id}` }))} />}
            </Card>
          </div>
          <Card title="Heeft aandacht nodig">
            {attention === 0 ? <p className="muted">Niets dat aandacht nodig heeft.</p> : (
              <div className="list att">
                {d.no_context.items.map((q) => (
                  <div className="ci" key={q.query + q.client}>
                    <span>“{q.query}” gaf niets<span className="muted"> · {q.client} · {q.n}×</span></span>
                    <a className="btn btn-sm btn-primary" href="#/capture">Beschrijf</a>
                  </div>))}
                {d.open_proposals.map((p) => (
                  <div className="ci" key={p.id}>
                    <span>Open voorstel raakt {p.deliveries} {p.deliveries === 1 ? "levering" : "leveringen"}<span className="muted"> · {p.title}</span></span>
                    <a className="btn btn-sm btn-secondary" href={`#/proposals/${p.id}/${p.version}`}>Beoordeel</a>
                  </div>))}
              </div>)}
          </Card>
        </div>
      </>}
    </div>);
}
