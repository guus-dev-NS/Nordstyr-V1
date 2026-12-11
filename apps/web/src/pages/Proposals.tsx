// Voorstellen: één inbox voor de eigenaar. Per voorstel het verschil met de gepubliceerde versie, goedkeuren of afwijzen met reden.
// Voorstellen komen uit de webapp of via MCP (propose_change) uit een AI-toepassing.
import { useState } from "react";
import { api, download, type Page, type Version } from "../api";
import { contentText, Markdown } from "../components/editor";
import { diffLines } from "../components/diff";
import { Card, ErrorNote } from "../components/ui";
import { go } from "../router";
import { useApi } from "../useApi";
import { ImportReview } from "./ImportReview";

type Proposal = { node_id: string; title: string; version: number; note: string | null; created_at: string;
  created_by: string | null; published_version: number | null };

type ImportItem = { id: string; title: string; parent_title: string; created_at: string; created_by_email: string | null; can_decide: boolean };

export function Proposals({ node, version }: { node?: string; version?: string }) {
  const list = useApi<Proposal[]>("/v1/library/proposals");
  const imports = useApi<ImportItem[]>("/v1/library/import-proposals");
  if (node === "import" && version) return <ImportReview id={version} />;
  if (node && version) return <Review node={node} version={Number(version)} onDone={() => { list.reload(); go("proposals"); }} />;
  return (
    <>
      <div className="head"><h1>Voorstellen</h1></div>
      {imports.data && imports.data.length > 0 && <Card title="Importvoorstellen (proces met taken en schema)">
        <div className="list">{imports.data.map((p) => (
          <a key={p.id} href={`#/proposals/import/${p.id}`}>
            <span>{p.title} <span className="muted">· onder {p.parent_title} · {p.created_by_email ?? "onbekend"} · {new Date(p.created_at).toLocaleDateString("nl-NL")}
              {!p.can_decide && " · wacht op de eigenaar"}</span></span>
            <span className="muted">›</span></a>))}</div>
      </Card>}
      <Card title="Wacht op jouw beoordeling">
        <ErrorNote error={list.error} />
        {list.data?.length === 0 && <p className="muted">Geen openstaande voorstellen voor pagina's waarvan je eigenaar bent.</p>}
        <div className="list">{list.data?.map((p) => (
          <a key={`${p.node_id}-${p.version}`} href={`#/proposals/${p.node_id}/${p.version}`}>
            <span>{p.title} <span className="muted">· v{p.version} · {p.created_by ?? "onbekend"} · {new Date(p.created_at).toLocaleDateString("nl-NL")}</span>
              {p.note && <span className="muted"> · “{p.note}”</span>}</span>
            <span className="muted">›</span></a>))}</div>
      </Card>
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
      <div className="head"><h1>{page.data?.title} · voorstel v{version}</h1>
        <a className="btn btn-sm btn-quiet" href={`#/library/${node}`}>Naar pagina</a></div>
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
      {v?.status === "proposed" && (
        <Card title="Beoordelen">
          {rejecting ? (
            <div className="stack">
              <textarea className="input" placeholder="Waarom wijs je dit af? De voorsteller ziet deze reden." value={reason}
                onChange={(e) => setReason(e.target.value)} aria-label="Reden" />
              <div className="row">
                <button className="btn btn-primary" disabled={!reason.trim()}
                  onClick={() => act(`/v1/library/nodes/${node}/versions/${version}/reject`, { reason })}>Afwijzen</button>
                <button className="btn btn-quiet" onClick={() => setRejecting(false)}>Annuleren</button>
              </div>
            </div>
          ) : (
            <div className="row">
              <button className="btn btn-primary" onClick={() => act(`/v1/library/nodes/${node}/versions/${version}/publish`)}>Goedkeuren en publiceren</button>
              <button className="btn btn-secondary" onClick={() => setRejecting(true)}>Afwijzen…</button>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
