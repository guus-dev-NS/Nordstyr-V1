// Overzicht Deliver: wat gaat er naar AI en waar faalt het? Geteld per AI-toepassing, nooit per persoon.
// Alles komt uit één lees-endpoint dat al op rechten gefilterd is (gewone gebruikers zien alleen eigen leveringen).
import { Card, ErrorNote, Kpi, PageHead, toneCount } from "../components/ui";
import { useApi } from "../useApi";
import { useT } from "../i18n";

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
  const t = useT();
  const o = useApi<Ov>("/v1/overview/deliver");
  const d = o.data;
  const attention = d ? d.no_context.items.length + d.open_proposals.length : 0;
  return (
    <div className="stack">
      <PageHead title={t("Deliver")} text={t("Wat gaat er naar AI en waar faalt het? Laatste {days} dagen{own}, geteld per AI-toepassing.", { days: d?.days ?? 7, own: d?.scope === "own" ? t(", alleen jouw leveringen") : "" })}
        actions={<><a className="btn btn-secondary" href="#/deliveries">{t("Leveringslog")}</a><a className="btn btn-primary" href="#/connect">{t("AI koppelen")}</a></>} />
      <ErrorNote error={o.error} />
      {d && <>
        <div className="kpis">
          <Kpi label={t("Leveringen")} value={d.total} pill={t("{n} dagen", { n: d.days })} sub={t("aan AI geleverd")} tone={d.total ? "neutral" : "warn"} href="#/deliveries" />
          <Kpi label={t("AI-toepassingen")} value={d.clients.length} sub={t("die context ophaalden")} tone={d.clients.length ? "neutral" : "warn"} href="#/connect" />
          <Kpi label={t("Zonder context")} value={d.no_context.total} pill={d.total ? t("{n}% van leveringen", { n: Math.round((d.no_context.total / d.total) * 100) }) : undefined}
            sub={t("vragen met leeg resultaat")} tone={toneCount(d.no_context.total, d.total > 0 && d.no_context.total / d.total >= 0.2)} href="#/deliveries" />
          <Kpi label={t("Open voorstel geraakt")} value={d.open_proposals.length} sub={t("geleverde pagina's met wijziging op komst")} tone={toneCount(d.open_proposals.length)} href="#/proposals" />
        </div>
        <div className="grid2">
          <div className="stack">
            <Card title={t("Per AI-toepassing")}>
              {d.clients.length === 0
                ? <p className="muted">{t("Nog niets geleverd.")} <a href="#/connect">{t("Koppel een AI")}</a>.</p>
                : <Bars total={d.total} rows={d.clients.map((c) => ({ key: c.client, label: c.client, n: c.n }))} />}
            </Card>
            <Card title={t("Meest geleverde pagina's")}>
              {d.top_pages.length === 0 ? <p className="muted">{t("Nog geen pagina's geleverd.")}</p>
                : <Bars total={d.total} rows={d.top_pages.map((p) => ({ key: p.id, label: p.title, n: p.deliveries, href: `#/library/${p.id}` }))} />}
            </Card>
          </div>
          <Card title={t("Heeft aandacht nodig")}>
            {attention === 0 ? <p className="muted">{t("Niets dat aandacht nodig heeft.")}</p> : (
              <div className="list att">
                {d.no_context.items.map((q) => (
                  <div className="ci tone-bad" data-flag={t("Geen antwoord")} key={q.query + q.client}>
                    <span>{t("“{query}” gaf niets", { query: q.query })}<span className="muted"> · {q.client} · {q.n}×</span></span>
                    <a className="btn btn-sm btn-primary" href="#/import">{t("Leg vast")}</a>
                  </div>))}
                {d.open_proposals.map((p) => (
                  <div className="ci tone-warn" data-flag={t("Voorstel")} key={p.id}>
                    <span>{t("Open voorstel raakt {n} {unit}", { n: p.deliveries, unit: p.deliveries === 1 ? t("levering") : t("leveringen") })}<span className="muted"> · {p.title}</span></span>
                    <a className="btn btn-sm btn-secondary" href={`#/proposals/${p.id}/${p.version}`}>{t("Beoordeel")}</a>
                  </div>))}
              </div>)}
          </Card>
        </div>
      </>}
    </div>);
}
