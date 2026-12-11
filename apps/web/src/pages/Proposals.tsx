// Voorstellen: één inbox voor de eigenaar. Per voorstel het verschil met de gepubliceerde versie, goedkeuren of afwijzen met reden.
// Voorstellen komen uit de webapp of via MCP (propose_change) uit een AI-toepassing.
import { useState } from "react";
import { api, download, type Page, type Version } from "../api";
import { contentText, Markdown } from "../components/editor";
import { diffLines } from "../components/diff";
import { Card, DataTable, ErrorNote, PageHead, StatusPill, Tabs } from "../components/ui";
import { go } from "../router";
import { useApi } from "../useApi";
import { ImportReview } from "./ImportReview";

type Proposal = { node_id: string; title: string; version: number; note: string | null; created_at: string;
  created_by: string | null; published_version: number | null };

type ImportItem = { id: string; title: string; parent_title: string; created_at: string; created_by_email: string | null; can_decide: boolean };

type Row = { key: string; title: string; kind: "page" | "import"; by: string; at: string; href: string; mine: boolean };

export function Proposals({ node, version }: { node?: string; version?: string }) {
  const list = useApi<Proposal[]>("/v1/proposals");
  const imports = useApi<ImportItem[]>("/v1/library/import-proposals");
  const [tab, setTab] = useState<"mine" | "all">("mine");
  if (node === "import" && version) return <ImportReview id={version} />;
  if (node && version) return <Review node={node} version={Number(version)} onDone={() => { list.reload(); go("proposals"); }} />;
  const rows: Row[] = [
    ...(imports.data ?? []).map((p): Row => ({ key: `i-${p.id}`, title: p.title, kind: "import", by: p.created_by_email ?? "onbekend",
      at: p.created_at, href: `#/proposals/import/${p.id}`, mine: p.can_decide })),
    ...(list.data ?? []).map((p): Row => ({ key: `${p.node_id}-${p.version}`, title: p.title, kind: "page", by: p.created_by ?? "onbekend",
      at: p.created_at, href: `#/proposals/${p.node_id}/${p.version}`, mine: true })),
  ].sort((x, y) => y.at.localeCompare(x.at));
  const mine = rows.filter((r) => r.mine);
  const shown = tab === "mine" ? mine : rows;
  return (
    <>
      <PageHead title="Voorstellen" count={mine.length} text="Wijzigingen en imports die wachten op beoordeling door een eigenaar." />
      <Tabs label="Voorstellen" active={tab} onSelect={(k) => setTab(k as "mine" | "all")}
        tabs={[{ key: "mine", label: "Wacht op mij", count: mine.length }, { key: "all", label: "Alles", count: rows.length }]} />
      <ErrorNote error={list.error ?? imports.error} />
      <DataTable label="Voorstellen" rows={shown} rowKey={(r) => r.key}
        searchText={(r) => `${r.title} ${r.by}`}
        empty={tab === "mine" ? "Niets dat op jouw beoordeling wacht." : "Geen openstaande voorstellen."}
        columns={[
          { key: "title", header: "Titel", render: (r) => <a href={r.href}>{r.title}</a> },
          { key: "type", header: "Type", render: (r) => r.kind === "import" ? "Import" : "Wijziging" },
          { key: "by", header: "Voorsteller", render: (r) => r.by },
          { key: "at", header: "Datum", render: (r) => new Date(r.at).toLocaleDateString("nl-NL") },
          { key: "st", header: "Status", render: (r) => r.mine ? <StatusPill tone="warn">Wacht op jou</StatusPill> : <StatusPill>Wacht op eigenaar</StatusPill> },
          { key: "go", header: "", render: (r) => r.mine ? <a className="btn btn-sm btn-secondary" href={r.href}>Beoordeel</a> : null },
        ]} />
    </>
  );
}

function Review({ node, version, onDone }: { node: string; version: number; onDone: () => void }) {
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
      <div className="crumbs"><a href="#/proposals">Voorstellen</a><span className="cur">{page.data?.title}</span></div>
      <PageHead title={`${page.data?.title ?? ""} · voorstel v${version}`}
        actions={<>
          <a className="btn btn-sm btn-quiet" href={`#/library/${node}`}>Naar pagina</a>
          {v?.status === "proposed" && !rejecting && <>
            <button className="btn btn-secondary" onClick={() => setRejecting(true)}>Afwijzen…</button>
            <button className="btn btn-primary" onClick={() => act(`/v1/nodes/${node}/versions/${version}/publish`)}>Goedkeuren</button>
          </>}
        </>} />
      <ErrorNote error={error ?? versions.error} />
      {v && v.status !== "proposed" && <div className="notice">Dit voorstel is al beoordeeld ({v.status}).</div>}
      {v && (
        <Card title={before ? `Verschil met gepubliceerde v${page.data?.version}` : "Nieuwe inhoud (nog niets gepubliceerd)"}
          actions={<button className="btn btn-sm btn-quiet" onClick={() => setView(view === "diff" ? "result" : "diff")}>
            {view === "diff" ? "Toon resultaat" : "Toon verschil"}</button>}>
          {v.note && <p className="muted">Toelichting: {v.note}</p>}
          {v.source_name && <p className="muted">Origineel bestand:{" "}
            <button className="btn btn-sm btn-quiet" onClick={() => download(`/v1/library/nodes/${node}/versions/${v.version}/source`, v.source_name!)
              .catch((e) => setError(e as Error))}>{v.source_name}</button></p>}
          {view === "diff"
            ? <pre className="diff">{diffLines(before, after).map((l, i) =>
                <div key={i} className={`diff-${l.kind}`}>{l.kind === "add" ? "+ " : l.kind === "del" ? "− " : "  "}{l.text}</div>)}</pre>
            : <Markdown text={after} />}
        </Card>
      )}
      {v?.status === "proposed" && rejecting && (
        <Card title="Afwijzen">
          <div className="stack">
            <textarea className="input" placeholder="Waarom wijs je dit af? De voorsteller ziet deze reden." value={reason}
              onChange={(e) => setReason(e.target.value)} aria-label="Reden" />
            <div className="row">
              <button className="btn btn-primary" disabled={!reason.trim()}
                onClick={() => act(`/v1/nodes/${node}/versions/${version}/reject`, { reason })}>Afwijzen bevestigen</button>
              <button className="btn btn-quiet" onClick={() => setRejecting(false)}>Annuleren</button>
            </div>
          </div>
        </Card>
      )}
    </>
  );
}
