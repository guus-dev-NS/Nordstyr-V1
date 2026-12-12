// Capture: een proces tekenen. Zelfde schema-editor als op de procespagina (FlowCanvas), nu op een leeg nieuw proces.
// Indienen maakt een importvoorstel (zoals document-import): de eigenaar van de afdeling keurt de hele boom goed.
import { lazy, Suspense, useState } from "react";
import { api, type FlowItem, type Item } from "../api";
import { Card, ErrorNote, Field, PageHead } from "../components/ui";
import { go } from "../router";
import { useT } from "../i18n";
import { useApi } from "../useApi";
import { childOf, levelName, topLevel, useMethodology } from "../methodology";

const FlowCanvas = lazy(() => import("../components/FlowCanvas"));
const none: FlowItem[] = [];

export function DrawProcess() {
  const t = useT();
  const kasten = useApi<Item[]>("/v1/library/contributable-nodes");
  const meth = useMethodology().data;
  const list = (kasten.data ?? []).filter((k) => k.position === topLevel(meth));
  const [kast, setKast] = useState("");
  const [title, setTitle] = useState("");
  const [started, setStarted] = useState(false);
  const [dirty, setDirty] = useState(false);

  async function submit(items: FlowItem[]) {
    const r = await api<{ id: string }>(`/v1/library/nodes/${kast}/draw-proposal`, { method: "POST", body: {
      title: title.trim(),
      items: items.map((i) => ({ key: i.id, title: i.title, kind: i.flow_kind,
        branches: i.branches.map((b) => ({ label: b.label, kind: b.kind, target: b.target_id ?? undefined, end_label: b.end_label ?? undefined })),
        depends_on: i.depends_on.map((d) => d.node_id) })) } });
    go(`proposals/import/${r.id}`);
  }

  return (
    <div className="stack">
      <PageHead title={t("Proces tekenen")} text={started ? title : t("Teken een nieuw proces en dien het in als voorstel.")}
        actions={<button type="button" className="btn btn-quiet btn-sm" onClick={() => started && dirty && !window.confirm(t("Je tekening gaat verloren. Annuleren?")) ? undefined : go("import")}>{t("Annuleren")}</button>} />
      <ol className="steps" aria-label={t("Stappen")}>
        <li className={started ? "done" : "cur"} aria-current={started ? undefined : "step"}>1 {t("Waar")}</li>
        <li className={started ? "cur" : undefined} aria-current={started ? "step" : undefined}>2 {t("Tekenen")}</li>
        <li>3 {t("Indienen")}</li>
      </ol>
      <ErrorNote error={kasten.error} />
      {!started
        ? <Card title={t("Waar komt het proces?")}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); setStarted(true); }}>
            <Field label={t("In welke afdeling?")}>
              <select className="input" value={kast} onChange={(e) => setKast(e.target.value)} required>
                <option value="">{t("Kies een afdeling")}</option>
                {list.map((k) => <option key={k.id} value={k.id}>{k.title}</option>)}
              </select>
            </Field>
            {kasten.data && list.length === 0 && <p className="muted">{t("Je mag nog in geen enkele afdeling bijdragen. Vraag de eigenaar van een afdeling om bijdragerecht.")}</p>}
            <Field label={t("Naam van het proces")}><input className="input" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} required /></Field>
            <div className="row"><button className="btn btn-primary" disabled={!kast || !title.trim()}>{t("Begin met tekenen")}</button></div>
          </form>
        </Card>
        : <Card title={title}>
          <p className="muted">{t("Sleep taken en beslispunten naar het schema en trek pijlen ertussen. De volgorde van boven naar beneden is de volgorde van het proces. Inhoud van de taken schrijf je nadat het voorstel is goedgekeurd.")}</p>
          <Suspense fallback={<p className="muted" role="status">{t("Editor laden…")}</p>}>
            <FlowCanvas id="new" items={none} noun={levelName(meth, childOf(meth, childOf(meth, topLevel(meth) ?? 0) ?? 0) ?? 0).toLowerCase()} onChange={() => {}} onDirty={setDirty} draft={{ onSubmit: submit }} />
          </Suspense>
          {!dirty && <div className="row"><button className="btn btn-quiet btn-sm" onClick={() => setStarted(false)}>{t("Andere afdeling of naam")}</button></div>}
        </Card>}
    </div>
  );
}
