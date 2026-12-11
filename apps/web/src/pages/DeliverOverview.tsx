// Overzicht Deliver: wat gaat er naar AI en waar faalt het? Geteld per AI-toepassing, nooit per persoon.
// Alles komt uit één lees-endpoint dat al op rechten gefilterd is (gewone gebruikers zien alleen eigen leveringen).
import { Card, ErrorNote, Kpi, PageHead, toneCount } from "../components/ui";
import { useApi } from "../useApi";

type Ov = {
  days: number; scope: "own" | "organization"; total: number;
  clients: { client: string; n: number }[];
  no_context: { total: number; items: { query: string; client: string; n: number }[] };
  top_pages: { id: string; title: string; deliveries: number }[];
  open_proposals: { id: string; title: string; version: number; deliveries: number }[];
};

function Bars({ rows, total }: { rows: { key: string; label: string; n: number; href?: string }[]; total?: number }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <div className="bars">
      {rows.map((r) => (
        <div className="bar" key={r.key}>
          {r.href ? <a href={r.href}>{r.label}</a> : <span>{r.label}</span>}
          <span className="bar-track tone-accent" aria-hidden="true"><span className="bar-fill" style={{ width: `${(r.n / max) * 100}%` }} /></span>
          <span className="bar-n">{r.n}{total ? ` · ${Math.round((r.n / total) * 100)}%` : ""}</span>
        </div>))}
    </div>);
}

export function DeliverOverview() {
  const o = useApi<Ov>("/v1/overview/deliver");
  const d = o.data;
  const attention = d ? d.no_context.items.length + d.open_proposals.length : 0;
  return (
    <div className="stack">
      <PageHead title="Deliver" text={`Wat gaat er naar AI en waar faalt het? Laatste ${d?.days ?? 7} dagen${d?.scope === "own" ? ", alleen jouw leveringen" : ""}, geteld per AI-toepassing.`}
        actions={<><a className="btn btn-secondary" href="#/deliveries">Leveringslog</a><a className="btn btn-primary" href="#/connect">AI koppelen</a></>} />
      <ErrorNote error={o.error} />
      {d && <>
        <div className="kpis">
          <Kpi label="Leveringen" value={d.total} pill={`${d.days} dagen`} sub="aan AI geleverd" tone={d.total ? "neutral" : "warn"} href="#/deliveries" />
          <Kpi label="AI-toepassingen" value={d.clients.length} sub="die context ophaalden" tone={d.clients.length ? "neutral" : "warn"} href="#/connect" />
          <Kpi label="Zonder context" value={d.no_context.total} pill={d.total ? `${Math.round((d.no_context.total / d.total) * 100)}% van leveringen` : undefined}
            sub="vragen met leeg resultaat" tone={toneCount(d.no_context.total, d.total > 0 && d.no_context.total / d.total >= 0.2)} href="#/deliveries" />
          <Kpi label="Open voorstel geraakt" value={d.open_proposals.length} sub="geleverde pagina's met wijziging op komst" tone={toneCount(d.open_proposals.length)} href="#/proposals" />
        </div>
        <div className="grid2">
          <div className="stack">
            <Card title="Per AI-toepassing">
              {d.clients.length === 0
                ? <p className="muted">Nog niets geleverd. <a href="#/connect">Koppel een AI</a>.</p>
                : <Bars total={d.total} rows={d.clients.map((c) => ({ key: c.client, label: c.client, n: c.n }))} />}
            </Card>
            <Card title="Meest geleverde pagina's">
              {d.top_pages.length === 0 ? <p className="muted">Nog geen pagina's geleverd.</p>
                : <Bars total={d.total} rows={d.top_pages.map((p) => ({ key: p.id, label: p.title, n: p.deliveries, href: `#/library/${p.id}` }))} />}
            </Card>
          </div>
          <Card title="Heeft aandacht nodig">
            {attention === 0 ? <p className="muted">Niets dat aandacht nodig heeft.</p> : (
              <div className="list att">
                {d.no_context.items.map((q) => (
                  <div className="ci tone-bad" data-flag="Geen antwoord" key={q.query + q.client}>
                    <span>“{q.query}” gaf niets<span className="muted"> · {q.client} · {q.n}×</span></span>
                    <a className="btn btn-sm btn-primary" href="#/import">Leg vast</a>
                  </div>))}
                {d.open_proposals.map((p) => (
                  <div className="ci tone-warn" data-flag="Voorstel" key={p.id}>
                    <span>Open voorstel raakt {p.deliveries} {p.deliveries === 1 ? "levering" : "leveringen"}<span className="muted"> · {p.title}</span></span>
                    <a className="btn btn-sm btn-secondary" href={`#/proposals/${p.id}/${p.version}`}>Beoordeel</a>
                  </div>))}
              </div>)}
          </Card>
        </div>
      </>}
    </div>);
}
