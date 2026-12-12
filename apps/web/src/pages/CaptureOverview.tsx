// Overzicht Capture: wat komt er binnen en waar is nog niets vastgelegd? Eigen bijdragen en wat je mag lezen, nooit per persoon.
import { Card, ErrorNote, Kpi, PageHead, toneCount } from "../components/ui";
import { levelLabel } from "../methodology";
import { useT } from "../i18n";
import { useApi } from "../useApi";

type Ov = {
  imported: number;
  mine_waiting: { id: string; title: string; version: number; created_at: string }[];
  stale_drafts: { id: string; title: string; days: number }[];
  empty_total: number;
  empty: { id: string; title: string; level: string; action: "import" | "describe"; path: string | null }[];
};

export function CaptureOverview() {
  const t = useT();
  const o = useApi<Ov>("/v1/overview/capture");
  const d = o.data;
  const noParts = d?.empty.filter((e) => e.action === "import") ?? [];
  const noContent = d?.empty.filter((e) => e.action !== "import") ?? [];
  const attention = d ? d.empty.length + d.stale_drafts.length : 0;
  return (
    <div className="stack">
      <PageHead title={t("Capture")} text={t("Wat is er binnengekomen en waar is nog niets vastgelegd? Alleen je eigen bijdragen en wat je mag lezen.")}
        actions={<><a className="btn btn-primary" href="#/import">{t("Document importeren")}</a><a className="btn btn-secondary" href="#/library">{t("Zelf schrijven")}</a></>} />
      <ErrorNote error={o.error} />
      {d && <>
        <div className="kpis">
          <Kpi label={t("Geïmporteerd")} value={d.imported} pill={t("30 dagen")} sub={t("documenten")} />
          <Kpi label={t("Wachten op eigenaar")} value={d.mine_waiting.length} sub={t("open voorstellen van jou")} href="#/proposals" />
          <Kpi label={t("Lege plekken")} value={d.empty_total} pill={d.empty_total ? t("vul aan") : t("alles gevuld")} sub={t("onderdelen zonder inhoud")} tone={toneCount(d.empty_total)} />
        </div>
        {attention === 0
          ? <p className="muted ok-line" role="status">✓ {t("Niets dat aandacht nodig heeft.")}</p>
          : <Card title={t("Heeft aandacht nodig")}>
            <Group title={t("Zonder onderdelen")} n={noParts.length}>
              {noParts.map((e) => <Row key={e.id} e={e} />)}
            </Group>
            <Group title={t("Zonder inhoud")} n={noContent.length}>
              {noContent.map((e) => <Row key={e.id} e={e} />)}
            </Group>
            <Group title={t("Stilstaande concepten")} n={d.stale_drafts.length}>
              {d.stale_drafts.map((e) => (
                <div className="ci tone-warn" data-flag={t("Stilstaand")} key={e.id}>
                  <span>{e.title}<span className="muted">{t("staat {n} dagen stil", { n: e.days })}</span></span>
                  <a className="btn btn-sm btn-secondary" href={`#/library/${e.id}`}>{t("Verder")}</a>
                </div>))}
            </Group>
          </Card>}
      </>}
    </div>);
}

type Item = Ov["empty"][number];

function Group({ title, n, children }: { title: string; n: number; children: React.ReactNode }) {
  if (!n) return null;
  return <section className="att-group"><h3 className="att-title">{title} <span className="muted">({n})</span></h3><div className="list att">{children}</div></section>;
}

function Row({ e }: { e: Item }) {
  const t = useT();
  return (
    <div className="ci tone-warn" data-flag={t("Leeg")}>
      <span>{levelLabel(e.level)} "{e.title}"{e.path && <span className="muted">{e.path}</span>}</span>
      {e.action === "import" ? <a className="btn btn-sm btn-primary" href="#/import">{t("Importeer")}</a>
        : <a className="btn btn-sm btn-secondary" href={`#/library/${e.id}/beschrijf`}>{t("Beschrijf")}</a>}
    </div>);
}
