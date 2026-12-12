// Voorstellen: één inbox voor de eigenaar. Per voorstel het verschil met de gepubliceerde versie, goedkeuren of afwijzen met reden.
// Voorstellen komen uit de webapp of via MCP (propose_change) uit een AI-toepassing.
import { useState } from "react";
import { api, download, type Page, type Version } from "../api";
import { contentText, Markdown } from "../components/editor";
import { diffLines } from "../components/diff";
import { Card, DataTable, ErrorNote, PageHead, StatusPill, Tabs } from "../components/ui";
import { go } from "../router";
import { fmtDateNum, useT } from "../i18n";
import { useApi } from "../useApi";
import { ImportReview } from "./ImportReview";

type Proposal = { node_id: string; title: string; version: number; note: string | null; created_at: string;
  created_by: string | null; published_version: number | null };

type ImportItem = { id: string; title: string; parent_title: string; created_at: string; created_by_email: string | null; can_decide: boolean };

type Row = { key: string; title: string; kind: "page" | "import"; by: string; at: string; href: string; mine: boolean };

export function Proposals({ node, version }: { node?: string; version?: string }) {
  const t = useT();
  const list = useApi<Proposal[]>("/v1/proposals");
  const imports = useApi<ImportItem[]>("/v1/library/import-proposals");
  const [tab, setTab] = useState<"mine" | "all">("mine");
  if (node === "import" && version) return <ImportReview id={version} />;
  if (node && version) return <Review node={node} version={Number(version)} onDone={() => { list.reload(); go("proposals"); }} />;
  const rows: Row[] = [
    ...(imports.data ?? []).map((p): Row => ({ key: `i-${p.id}`, title: p.title, kind: "import", by: p.created_by_email ?? t("onbekend"),
      at: p.created_at, href: `#/proposals/import/${p.id}`, mine: p.can_decide })),
    ...(list.data ?? []).map((p): Row => ({ key: `${p.node_id}-${p.version}`, title: p.title, kind: "page", by: p.created_by ?? t("onbekend"),
      at: p.created_at, href: `#/proposals/${p.node_id}/${p.version}`, mine: true })),
  ].sort((x, y) => y.at.localeCompare(x.at));
  const mine = rows.filter((r) => r.mine);
  const shown = tab === "mine" ? mine : rows;
  return (
    <>
      <PageHead title={t("Voorstellen")} count={mine.length} text={t("Wijzigingen en imports die wachten op beoordeling door een eigenaar.")} />
      <Tabs label="Voorstellen" active={tab} onSelect={(k) => setTab(k as "mine" | "all")}
        tabs={[{ key: "mine", label: t("Wacht op mij"), count: mine.length }, { key: "all", label: t("Alles"), count: rows.length }]} />
      <ErrorNote error={list.error ?? imports.error} />
      <DataTable label="Voorstellen" rows={shown} rowKey={(r) => r.key}
        searchText={(r) => `${r.title} ${r.by}`}
        empty={tab === "mine" ? t("Niets dat op jouw beoordeling wacht.") : t("Geen openstaande voorstellen.")}
        columns={[
          { key: "title", header: t("Titel"), render: (r) => <a href={r.href}>{r.title}</a> },
          { key: "type", header: t("Type"), render: (r) => r.kind === "import" ? t("Import") : t("Wijziging") },
          { key: "by", header: t("Voorsteller"), render: (r) => r.by },
          { key: "at", header: t("Datum"), render: (r) => fmtDateNum(r.at) },
          { key: "st", header: t("Status"), render: (r) => r.mine ? <StatusPill tone="warn">{t("Wacht op jou")}</StatusPill> : <StatusPill>{t("Wacht op eigenaar")}</StatusPill> },
          { key: "go", header: "", render: (r) => r.mine ? <a className="btn btn-sm btn-secondary" href={r.href}>{t("Beoordeel")}</a> : null },
        ]} />
    </>
  );
}

function Review({ node, version, onDone }: { node: string; version: number; onDone: () => void }) {
  const t = useT();
  const page = useApi<Page>(`/v1/nodes/${node}`);
  const versions = useApi<(Version & { note?: string | null })[]>(`/v1/library/nodes/${node}/versions`);
  const [reason, setReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [view, setView] = useState<"diff" | "result">("diff");
  const [error, setError] = useState<Error | null>(null);
  const v = versions.data?.find((x) => x.version === version);
  const before = page.data?.version ? contentText(page.data.content) : "";
  const after = v ? contentText(v.content) : "";
  const act = async (path: string, body?: unknown) => {
    try { await api(path, { method: "POST", body }); onDone(); } catch (e) { setError(e as Error); }
  };
  return (
    <>
      <div className="crumbs"><a href="#/proposals">{t("Voorstellen")}</a><span className="cur">{page.data?.title}</span></div>
      <PageHead title={t("{title} · voorstel v{v}", { title: page.data?.title ?? "", v: version })}
        actions={<>
          <a className="btn btn-sm btn-quiet" href={`#/library/${node}`}>{t("Naar pagina")}</a>
          {v?.status === "proposed" && !rejecting && <>
            <button className="btn btn-secondary" onClick={() => setRejecting(true)}>{t("Afwijzen…")}</button>
            <button className="btn btn-primary" onClick={() => act(`/v1/nodes/${node}/versions/${version}/publish`)}>{t("Goedkeuren")}</button>
          </>}
        </>} />
      <ErrorNote error={error ?? versions.error} />
      {v && v.status !== "proposed" && <div className="notice">{t("Dit voorstel is al beoordeeld ({status}).", { status: v.status })}</div>}
      {v && (
        <Card title={before ? t("Verschil met gepubliceerde v{v}", { v: page.data?.version ?? "" }) : t("Nieuwe inhoud (nog niets gepubliceerd)")}
          actions={<button className="btn btn-sm btn-quiet" onClick={() => setView(view === "diff" ? "result" : "diff")}>
            {view === "diff" ? t("Toon resultaat") : t("Toon verschil")}</button>}>
          {v.note && <p className="muted">{t("Toelichting: {note}", { note: v.note })}</p>}
          {v.source_name && <p className="muted">{t("Origineel bestand:")}{" "}
            <button className="btn btn-sm btn-quiet" onClick={() => download(`/v1/library/nodes/${node}/versions/${v.version}/source`, v.source_name!)
              .catch((e) => setError(e as Error))}>{v.source_name}</button></p>}
          {view === "diff"
            ? <pre className="diff">{diffLines(before, after).map((l, i) =>
                <div key={i} className={`diff-${l.kind}`}>{l.kind === "add" ? "+ " : l.kind === "del" ? "− " : "  "}{l.text}</div>)}</pre>
            : <Markdown text={after} />}
        </Card>
      )}
      {v?.status === "proposed" && rejecting && (
        <Card title={t("Afwijzen")}>
          <div className="stack">
            <textarea className="input" placeholder={t("Waarom wijs je dit af? De voorsteller ziet deze reden.")} value={reason}
              onChange={(e) => setReason(e.target.value)} aria-label={t("Reden")} />
            <div className="row">
              <button className="btn btn-primary" disabled={!reason.trim()}
                onClick={() => act(`/v1/nodes/${node}/versions/${version}/reject`, { reason })}>{t("Afwijzen bevestigen")}</button>
              <button className="btn btn-quiet" onClick={() => setRejecting(false)}>{t("Annuleren")}</button>
            </div>
          </div>
        </Card>
      )}
    </>
  );
}
