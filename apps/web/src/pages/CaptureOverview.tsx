// Overzicht Capture: wat komt er binnen en waar is nog niets vastgelegd? Eigen bijdragen en wat je mag lezen, nooit per persoon.
import { Card, ErrorNote } from "../components/ui";
import { useApi } from "../useApi";

type Ov = {
  imported: number;
  mine_waiting: { id: string; title: string; version: number; created_at: string }[];
  stale_drafts: { id: string; title: string; days: number }[];
  empty_total: number;
  empty: { id: string; title: string; level: "process" | "task"; path: string | null }[];
};

const Kpi = ({ label, value, sub, warn, href }: { label: string; value: string; sub: string; warn?: boolean; href?: string }) => {
  const body = <><span className="label">{label}</span><div className="tile-n">{value}</div><span className="muted">{sub}</span></>;
  return href ? <a className={`card tile kpi${warn ? " warn" : ""}`} href={href}>{body}</a> : <section className={`card tile kpi${warn ? " warn" : ""}`}>{body}</section>;
};

export function CaptureOverview() {
  const o = useApi<Ov>("/v1/overview/capture");
  const d = o.data;
  const attention = d ? d.empty.length + d.stale_drafts.length : 0;
  return (
    <div className="stack">
      <div className="head">
        <div><h1>Capture</h1>
          <p className="muted">Wat is er binnengekomen en waar is nog niets vastgelegd? Alleen je eigen bijdragen en wat je mag lezen.</p></div>
        <span className="row"><a className="btn btn-primary" href="#/import">Document importeren</a><a className="btn btn-secondary" href="#/library">Zelf schrijven</a></span>
      </div>
      <ErrorNote error={o.error} />
      {d && <>
        <div className="kpis">
          <Kpi label="Geïmporteerd" value={String(d.imported)} sub="documenten, 30 dagen" />
          <Kpi label="Wachten op eigenaar" value={String(d.mine_waiting.length)} sub="open voorstellen van jou" href="#/proposals" />
          <Kpi label="Lege plekken" value={String(d.empty_total)} sub="processen en taken zonder inhoud" warn={d.empty_total > 0} />
        </div>
        <Card title="Heeft aandacht nodig">
          {attention === 0 ? <p className="muted">Niets dat aandacht nodig heeft.</p> : (
            <div className="list att">
              {d.empty.map((e) => (
                <div className="ci" key={e.id}>
                  <span>{e.level === "process" ? "Proces" : "Taak"} "{e.title}" {e.level === "process" ? "heeft geen taken" : "heeft geen stappen"}{e.path && <span className="muted"> · {e.path}</span>}</span>
                  {e.level === "process" ? <a className="btn btn-sm btn-primary" href="#/import">Importeer</a>
                    : <a className="btn btn-sm btn-secondary" href={`#/library/${e.id}/beschrijf`}>Beschrijf</a>}
                </div>))}
              {d.stale_drafts.map((e) => (
                <div className="ci" key={e.id}>
                  <span>Mijn concept "{e.title}" staat {e.days} dagen stil</span>
                  <a className="btn btn-sm btn-secondary" href={`#/library/${e.id}`}>Verder</a>
                </div>))}
            </div>)}
        </Card>
      </>}
    </div>);
}
