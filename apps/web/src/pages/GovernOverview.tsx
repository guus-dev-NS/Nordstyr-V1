// Overzicht Govern: wat wacht op eigenaren en hoe ver is de kennisbank klaar voor AI?
// Per afdeling en pagina, nooit per persoon. Eén lees-endpoint dat al op rechten gefilterd is.
import { Card, ErrorNote } from "../components/ui";
import { useApi } from "../useApi";

type Ov = {
  waiting: { id: string; title: string; version: number; created_at: string }[];
  review_due: { id: string; title: string; due_at: string }[];
  items: { label: string; total: number; ready: number };
  gaps: { id: string; title: string; path: string | null }[];
  groups: { id: string; title: string; total: number; ready: number }[];
};

const Kpi = ({ label, value, sub, warn, href }: { label: string; value: string; sub: string; warn?: boolean; href?: string }) => {
  const body = <><span className="label">{label}</span><div className="tile-n">{value}</div><span className="muted">{sub}</span></>;
  return href ? <a className={`card tile kpi${warn ? " warn" : ""}`} href={href}>{body}</a> : <section className={`card tile kpi${warn ? " warn" : ""}`}>{body}</section>;
};
const date = (iso: string) => new Date(iso).toLocaleDateString("nl-NL", { day: "numeric", month: "short" });

export function GovernOverview({ filter }: { filter?: string }) {
  const o = useApi<Ov>("/v1/overview/govern");
  const d = o.data;
  const pct = d && d.items.total ? Math.round((d.items.ready / d.items.total) * 100) : null;
  const attention = d ? d.waiting.length + d.review_due.length + d.gaps.length : 0;
  return (
    <div className="stack">
      <div className="head">
        <div><h1>Govern</h1>
          <p className="muted">Wat wacht op eigenaren en hoe ver is de kennisbank klaar voor AI? Per afdeling en pagina.</p></div>
        <span className="row"><a className="btn btn-secondary" href="#/proposals">Voorstellen</a><a className="btn btn-primary" href="#/library">Kennisbank</a></span>
      </div>
      <ErrorNote error={o.error} />
      {d && <>
        <div className="kpis">
          <Kpi label="Wachten op jou" value={String(d.waiting.length)} sub="voorstellen" warn={d.waiting.length > 0} href="#/proposals" />
          <Kpi label="Review verlopen" value={String(d.review_due.length)} sub="pagina's" warn={d.review_due.length > 0} href="#/govern/review" />
          <Kpi label="Taken zonder versie" value={String(d.items.total - d.items.ready)} sub="nog niets gepubliceerd" warn={d.items.total > d.items.ready} href="#/govern/gaps" />
          <Kpi label="Klaar voor AI" value={pct === null ? "–" : `${pct}%`} sub={`${d.items.ready} van ${d.items.total} taken gepubliceerd`} href="#/library" />
        </div>
        {filter === "review" && <Card title="Review verlopen">{d.review_due.length === 0 ? <p className="muted">Geen pagina's met verlopen review.</p> :
          <div className="list att">{d.review_due.map((p) => <div className="ci" key={p.id}><span>{p.title}<span className="muted"> · sinds {date(p.due_at)}</span></span>
            <a className="btn btn-sm btn-secondary" href={`#/library/${p.id}`}>Open</a></div>)}</div>}</Card>}
        {filter === "gaps" && <Card title="Taken zonder versie">{d.gaps.length === 0 ? <p className="muted">Alle taken hebben een gepubliceerde versie.</p> :
          <div className="list att">{d.gaps.map((p) => <div className="ci" key={p.id}><span>{p.title}{p.path && <span className="muted"> · {p.path}</span>}</span>
            <a className="btn btn-sm btn-secondary" href={`#/library/${p.id}`}>Open</a></div>)}</div>}</Card>}
        <div className="grid2">
          <Card title="Klaar voor AI per afdeling">
            {d.groups.length === 0 ? <p className="muted">Nog geen afdelingen met taken.</p> : (
              <div className="bars">
                {d.groups.map((k) => (
                  <div className="bar" key={k.id}>
                    <a href={`#/library/${k.id}`}>{k.title}</a>
                    <span className="bar-track" aria-hidden="true"><span className="bar-fill" style={{ width: `${(k.ready / k.total) * 100}%` }} /></span>
                    <span className="bar-n">{k.ready}/{k.total}</span>
                  </div>))}
              </div>)}
          </Card>
          <Card title="Heeft aandacht nodig">
            {attention === 0 ? <p className="muted">Niets dat aandacht nodig heeft.</p> : (
              <div className="list att">
                {d.waiting.map((p) => (
                  <div className="ci" key={`w${p.id}${p.version}`}>
                    <span>Nieuw voorstel: {p.title}<span className="muted"> · {date(p.created_at)}</span></span>
                    <a className="btn btn-sm btn-primary" href={`#/proposals/${p.id}/${p.version}`}>Beoordeel</a>
                  </div>))}
                {d.review_due.map((p) => (
                  <div className="ci" key={`r${p.id}`}>
                    <span>Review verlopen: {p.title}<span className="muted"> · sinds {date(p.due_at)}</span></span>
                    <a className="btn btn-sm btn-secondary" href={`#/library/${p.id}`}>Open</a>
                  </div>))}
                {d.gaps.map((p) => (
                  <div className="ci" key={`g${p.id}`}>
                    <span>Taak zonder gepubliceerde versie: {p.title}{p.path && <span className="muted"> · {p.path}</span>}</span>
                    <a className="btn btn-sm btn-secondary" href={`#/library/${p.id}`}>Open</a>
                  </div>))}
              </div>)}
          </Card>
        </div>
      </>}
    </div>);
}
