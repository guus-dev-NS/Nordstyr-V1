// Overzicht Govern: wat wacht op eigenaren en hoe ver is de kennisbank klaar voor AI?
// Per afdeling en pagina, nooit per persoon. Eén lees-endpoint dat al op rechten gefilterd is.
import { Card, ErrorNote, Kpi, Progress, toneCount, toneOf } from "../components/ui";
import { useApi } from "../useApi";

type Ov = {
  waiting: { id: string; title: string; version: number; created_at: string }[];
  review_due: { id: string; title: string; due_at: string }[];
  items: { label: string; total: number; ready: number };
  gaps: { id: string; title: string; path: string | null }[];
  groups: { id: string; title: string; total: number; ready: number }[];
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
          <Kpi label="Wachten op jou" value={d.waiting.length} pill={d.waiting.length ? "beoordeel" : "niets open"} sub="voorstellen" tone={toneCount(d.waiting.length)} href="#/proposals" />
          <Kpi label="Review verlopen" value={d.review_due.length} pill={d.review_due.length ? "actie nodig" : "op tijd"} sub="pagina's" tone={toneCount(d.review_due.length, true)} href="#/govern/review" />
          <Kpi label="Taken zonder versie" value={d.items.total - d.items.ready} pill={`van ${d.items.total} taken`} sub="nog niets gepubliceerd"
            tone={toneCount(d.items.total - d.items.ready)} href="#/govern/gaps" />
          <Kpi label="Klaar voor AI" value={pct === null ? "–" : `${pct}%`} pill={`${d.items.ready} van ${d.items.total}`} sub="taken gepubliceerd"
            tone={pct === null ? "neutral" : toneOf(pct)} href="#/library" />
        </div>
        {filter === "review" && <Card title="Review verlopen">{d.review_due.length === 0 ? <p className="muted">Geen pagina's met verlopen review.</p> :
          <div className="list att">{d.review_due.map((p) => <div className="ci tone-bad" data-flag="Verlopen" key={p.id}><span>{p.title}<span className="muted"> · sinds {date(p.due_at)}</span></span>
            <a className="btn btn-sm btn-secondary" href={`#/library/${p.id}`}>Open</a></div>)}</div>}</Card>}
        {filter === "gaps" && <Card title="Taken zonder versie">{d.gaps.length === 0 ? <p className="muted">Alle taken hebben een gepubliceerde versie.</p> :
          <div className="list att">{d.gaps.map((p) => <div className="ci tone-warn" data-flag="Zonder versie" key={p.id}><span>{p.title}{p.path && <span className="muted"> · {p.path}</span>}</span>
            <a className="btn btn-sm btn-secondary" href={`#/library/${p.id}`}>Open</a></div>)}</div>}</Card>}
        <div className="grid2">
          <Card title="Klaar voor AI per afdeling">
            {d.groups.length === 0 ? <p className="muted">Nog geen afdelingen met taken.</p> : (
              <div className="bars">
                {d.groups.map((k) => <Progress key={k.id} norm label={k.title} href={`#/library/${k.id}`} done={k.ready} total={k.total} note="taken klaar voor AI" />)}
              </div>)}
          </Card>
          <Card title="Heeft aandacht nodig">
            {attention === 0 ? <p className="muted">Niets dat aandacht nodig heeft.</p> : (
              <div className="list att">
                {d.waiting.map((p) => (
                  <div className="ci tone-warn" data-flag="Nieuw" key={`w${p.id}${p.version}`}>
                    <span>Nieuw voorstel: {p.title}<span className="muted"> · {date(p.created_at)}</span></span>
                    <a className="btn btn-sm btn-primary" href={`#/proposals/${p.id}/${p.version}`}>Beoordeel</a>
                  </div>))}
                {d.review_due.map((p) => (
                  <div className="ci tone-bad" data-flag="Verlopen" key={`r${p.id}`}>
                    <span>Review verlopen: {p.title}<span className="muted"> · sinds {date(p.due_at)}</span></span>
                    <a className="btn btn-sm btn-secondary" href={`#/library/${p.id}`}>Open</a>
                  </div>))}
                {d.gaps.map((p) => (
                  <div className="ci tone-warn" data-flag="Zonder versie" key={`g${p.id}`}>
                    <span>Taak zonder gepubliceerde versie: {p.title}{p.path && <span className="muted"> · {p.path}</span>}</span>
                    <a className="btn btn-sm btn-secondary" href={`#/library/${p.id}`}>Open</a>
                  </div>))}
              </div>)}
          </Card>
        </div>
      </>}
    </div>);
}
