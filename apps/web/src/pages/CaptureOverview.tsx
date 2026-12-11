// Overzicht Capture: wat komt er binnen en waar is nog niets vastgelegd? Eigen bijdragen en wat je mag lezen, nooit per persoon.
import { Card, ErrorNote, Kpi, toneCount } from "../components/ui";
import { useApi } from "../useApi";

type Ov = {
  imported: number;
  mine_waiting: { id: string; title: string; version: number; created_at: string }[];
  stale_drafts: { id: string; title: string; days: number }[];
  empty_total: number;
  empty: { id: string; title: string; level: string; action: "import" | "describe"; path: string | null }[];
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
          <Kpi label="Geïmporteerd" value={d.imported} pill="30 dagen" sub="documenten" />
          <Kpi label="Wachten op eigenaar" value={d.mine_waiting.length} sub="open voorstellen van jou" href="#/proposals" />
          <Kpi label="Lege plekken" value={d.empty_total} pill={d.empty_total ? "vul aan" : "alles gevuld"} sub="onderdelen zonder inhoud" tone={toneCount(d.empty_total)} />
        </div>
        <Card title="Heeft aandacht nodig">
          {attention === 0 ? <p className="muted">Niets dat aandacht nodig heeft.</p> : (
            <div className="list att">
              {d.empty.map((e) => (
                <div className="ci tone-warn" data-flag="Leeg" key={e.id}>
                  <span>{e.level} "{e.title}" {e.action === "import" ? "heeft geen onderdelen" : "heeft geen inhoud"}{e.path && <span className="muted"> · {e.path}</span>}</span>
                  {e.action === "import" ? <a className="btn btn-sm btn-primary" href="#/import">Importeer</a>
                    : <a className="btn btn-sm btn-secondary" href={`#/library/${e.id}/beschrijf`}>Beschrijf</a>}
                </div>))}
              {d.stale_drafts.map((e) => (
                <div className="ci tone-warn" data-flag="Stilstaand" key={e.id}>
                  <span>Mijn concept "{e.title}" staat {e.days} dagen stil</span>
                  <a className="btn btn-sm btn-secondary" href={`#/library/${e.id}`}>Verder</a>
                </div>))}
            </div>)}
        </Card>
      </>}
    </div>);
}
