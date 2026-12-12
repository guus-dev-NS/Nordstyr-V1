// Volgorde van taken (op een Proces) of stappen (op een Taak): lijst met slepen en pijltjes, beslispunten met takken,
// "tegelijk" en "pas na". Wie 'own' heeft bewerkt direct (met audit); anderen lezen. Het schema (ProcessFlow + elkjs)
// staat achter "Toon schema", standaard dicht, en wordt pas geladen als iemand het opent; open/dicht wordt niet onthouden.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { api, type Flow, type FlowBranch, type FlowItem, type Item } from "../api";
import { Card, ErrorNote, Field } from "../components/ui";
import { N, useT } from "../i18n";
import { useApi } from "../useApi";
import { flowChild, levelLabel, plural, useMethodology } from "../methodology";

const ready = { ready: [N("klaar"), "tag-ok"], waiting: [N("wacht"), "tag-revise"], gap: [N("nog te beschrijven"), "tag-line"] } as const;
type Toast = { text: string; undo?: () => Promise<unknown> };
const ProcessFlow = lazy(() => import("../components/ProcessFlow"));
const FlowCanvas = lazy(() => import("../components/FlowCanvas"));

export function FlowEditor({ id }: { id: string }) {
  const t = useT();
  const flow = useApi<Flow>(`/v1/library/nodes/${id}/flow`);
  const meth = useMethodology().data;
  const [items, setItems] = useState<FlowItem[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [del, setDel] = useState<string | null>(null); // rij die op bevestiging van verwijderen wacht
  const drag = useRef<number | null>(null);
  const [schema, setSchema] = useState(false); // standaard dicht, op elke pagina
  const [editing, setEditing] = useState(false); // schema bewerken met slepen (alleen desktop, alleen met bewerkrecht)
  const [dirty, setDirty] = useState(false); // concept in de editor met niet-opgeslagen wijzigingen
  const [leaving, setLeaving] = useState(false);
  const toggle = () => { setSchema(!schema); setEditing(false); };
  useEffect(() => { if (flow.data) setItems(flow.data.items); }, [flow.data]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(null), 8000); return () => clearTimeout(timer); }, [toast]);
  const f = flow.data;
  if (!f) return <ErrorNote error={flow.error} />;
  const edit = f.can_edit;

  // Eén wijziging: uitvoeren, daarna opnieuw laden (tenzij de lijst al klopt).
  const act = async (fn: () => Promise<unknown>, tst?: Toast, reload = true) => {
    setError(null);
    try { await fn(); if (tst) setToast(tst); } catch (e) { setError(e as Error); reload = true; }
    if (reload) flow.reload();
  };
  const patch = (it: FlowItem, body: object, text: string) =>
    act(() => api(`/v1/library/nodes/${it.id}/flow`, { method: "PATCH", body }), { text });
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const prev = items[from - 1]?.id ?? null;
    const next = [...items];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    setItems(next);
    const at = (after: string | null) => api(`/v1/library/nodes/${it.id}/flow`, { method: "PATCH", body: { after } });
    void act(() => at(next[to - 1]?.id ?? null), { text: t("Volgorde gewijzigd"), undo: async () => { await at(prev); flow.reload(); } }, false);
  };
  const title = (tid: string | null) => items.find((i) => i.id === tid)?.title ?? t("onbekend");
  const noun = (flowChild(meth, f.position)?.name ?? "").toLowerCase();
  const nouns = plural(noun);

  return (
    <Card title={t("{name} in volgorde", { name: `${nouns[0]?.toUpperCase() ?? ""}${nouns.slice(1)}` })}
      actions={<span className="row">
        {edit && <button className="btn btn-quiet btn-sm desk-only" aria-pressed={editing} aria-controls={`schema-${id}`}
          onClick={() => { if (editing && dirty) { setLeaving(true); return; } setEditing(!editing); setSchema(false); }}>{editing ? t("Klaar met bewerken") : t("Bewerk schema")}</button>}
        {items.length > 0 && !editing &&
          <button className="btn btn-quiet btn-sm" aria-expanded={schema} aria-controls={`schema-${id}`} onClick={toggle}>{schema ? t("Verberg schema") : t("Toon schema")}</button>}
      </span>}>
      <ErrorNote error={error} />
      {leaving && (
        <div className="fe-panel row" role="alertdialog" aria-label={t("Wijzigingen weggooien")}>
          <span>{t("Er zijn niet-opgeslagen wijzigingen. Weggooien en sluiten?")}</span>
          <button className="btn btn-primary btn-sm" onClick={() => { setLeaving(false); setEditing(false); }}>{t("Weggooien")}</button>
          <button className="btn btn-quiet btn-sm" onClick={() => setLeaving(false)}>{t("Verder bewerken")}</button>
        </div>)}
      <div data-slot="flow-schema" id={`schema-${id}`}>
        {editing && (
          <Suspense fallback={<p className="muted" role="status">{t("Editor laden…")}</p>}>
            <FlowCanvas id={id} items={items} noun={noun} onChange={flow.reload} onDirty={setDirty} />
          </Suspense>)}
        {schema && !editing && items.length > 0 && (
          <Suspense fallback={<p className="muted" role="status">{t("Schema laden…")}</p>}>
            <ProcessFlow items={items} title={f.title} noun={noun} />
          </Suspense>)}
      </div>
      {!items.length && <p className="muted">{t("Nog geen {name}.", { name: nouns })}</p>}
      <ol className="flow" aria-label={t("Volgorde")}>
        {items.map((it, i) => (
          <li key={it.id} className={`flow-item${it.flow_kind === "decision" ? " dec" : ""}${it.flow_lane === "side" ? " side" : ""}`}
            draggable={edit} onDragStart={() => { drag.current = i; }} onDragOver={(e) => edit && e.preventDefault()}
            onDrop={() => { if (drag.current !== null) move(drag.current, i); drag.current = null; }}>
            <div className="flow-main">
              {edit && <span className="flow-grip" aria-hidden="true">⋮⋮</span>}
              <span className="flow-no">{i + 1}</span>
              <a className="flow-title" href={`#/library/${it.id}`}>{it.flow_kind === "decision" && "◇ "}{it.title}</a>
              {it.flow_parallel && i > 0 && <span className="tag tag-plain">{t("tegelijk")}</span>}
              {it.flow_lane === "side" && <span className="tag tag-plain">{t("zijtak")}</span>}
              {it.readiness && <span className={`tag ${ready[it.readiness][1]}`}>{t(ready[it.readiness][0])}</span>}
              {edit && (
                <details className="menu flow-menu" onClick={(e) => { if ((e.target as HTMLElement).closest("button")) e.currentTarget.removeAttribute("open"); }}>
                  <summary className="btn btn-quiet btn-sm" aria-label={t("Meer acties: {name}", { name: it.title })}>⋯</summary>
                  <div className="flow-menu-pop" role="menu">
                    <button role="menuitem" className="flow-mi" aria-label={t("Opties: {name}", { name: it.title })} onClick={() => setOpen(open === it.id ? null : it.id)}>{t("Opties")}</button>
                    <button role="menuitem" className="flow-mi" aria-label={t("Omhoog: {name}", { name: it.title })} disabled={i === 0} onClick={() => move(i, i - 1)}>{t("Omhoog")}</button>
                    <button role="menuitem" className="flow-mi" aria-label={t("Omlaag: {name}", { name: it.title })} disabled={i === items.length - 1} onClick={() => move(i, i + 1)}>{t("Omlaag")}</button>
                    <button role="menuitem" className="flow-mi flow-mi-bad" aria-label={t("Verwijderen: {name}", { name: it.title })} onClick={() => setDel(del === it.id ? null : it.id)}>{t("Verwijderen")}</button>
                  </div>
                </details>)}
            </div>
            {(it.branches.length > 0 || it.depends_on.length > 0) && (
              <div className="flow-sub muted">
                {it.branches.map((b) => <span key={b.id}><b>{b.label}</b> → {b.kind === "next" ? t("doorgaan") : b.kind === "end" ? `${t("einde")}${b.end_label ? `: ${b.end_label}` : ""}` : title(b.target_id)}</span>)}
                {it.depends_on.map((d) => <span key={d.id}>{t("Pas na:")} <a href={`#/library/${d.node_id}`}>{d.title}</a></span>)}
              </div>)}
            {edit && del === it.id && (
              <div className="fe-panel row" role="alertdialog" aria-label={t("Verwijderen bevestigen: {name}", { name: it.title })}>
                <span>
                  {it.readiness === "ready" ? `${t("“{title}” heeft gepubliceerde inhoud die verloren gaat.", { title: it.title })} `
                    : it.readiness === "waiting" ? `${t("“{title}” heeft een open voorstel dat vervalt.", { title: it.title })} ` : ""}
                  {t("Ook alles eronder wordt verwijderd. Verwijderen?")}
                </span>
                <button className="btn btn-primary btn-sm" onClick={() => { setDel(null); void act(() => api(`/v1/library/nodes/${it.id}`, { method: "DELETE" }), { text: t("“{title}” verwijderd", { title: it.title }) }); }}>{t("Definitief verwijderen")}</button>
                <button className="btn btn-quiet btn-sm" onClick={() => setDel(null)}>{t("Annuleren")}</button>
              </div>)}
            {edit && open === it.id && <Options it={it} first={i === 0} items={items} act={act} patch={patch} />}
          </li>))}
      </ol>
      {edit && <p className="muted">{t("Sleep aan ⋮⋮ of gebruik het ⋯-menu. Nieuwe {name} voeg je hieronder toe; markeer ze hier via ⋯ › Opties als beslispunt.", { name: nouns })}</p>}
      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && <button className="btn btn-quiet btn-sm" onClick={() => { const u = toast.undo!; setToast(null); void act(u, undefined, false); }}>{t("Ongedaan maken")}</button>}
        </div>)}
    </Card>
  );
}

type Act = (fn: () => Promise<unknown>, t?: Toast, reload?: boolean) => Promise<void>;
function Options({ it, first, items, act, patch }: { it: FlowItem; first: boolean; items: FlowItem[]; act: Act; patch: (it: FlowItem, b: object, t: string) => Promise<void> }) {
  const t = useT();
  const [picking, setPicking] = useState(false);
  const url = `/v1/library/nodes/${it.id}`;
  const others = items.filter((i) => i.id !== it.id);
  const decide = (on: boolean) => act(async () => {
    await api(`${url}/flow`, { method: "PATCH", body: { flow_kind: on ? "decision" : "task" } });
    if (on && !it.branches.length) {   // standaard: Ja gaat door, Nee eindigt
      await api(`${url}/branches`, { method: "POST", body: { label: t("Ja"), kind: "next" } });
      await api(`${url}/branches`, { method: "POST", body: { label: t("Nee"), kind: "end", end_label: t("Einde") } });
    }
  }, { text: on ? t("Beslispunt gemaakt") : t("Weer een gewone taak") });
  const branch = (b: FlowBranch, body: object) => act(() => api(`${url}/branches/${b.id}`, { method: "PATCH", body }));
  return (
    <div className="flow-opts stack">
      <div className="row">
        <label className="check"><input type="checkbox" checked={it.flow_kind === "decision"} onChange={(e) => decide(e.target.checked)} /> {t("Beslispunt")}</label>
        <label className="check"><input type="checkbox" checked={it.flow_lane === "side"} onChange={(e) => patch(it, { flow_lane: e.target.checked ? "side" : "main" }, t("Zijtak aangepast"))} /> {t("Zijtak")}</label>
        <label className="check"><input type="checkbox" disabled={first} checked={it.flow_parallel && !first} onChange={(e) => patch(it, { flow_parallel: e.target.checked }, t("Tegelijk aangepast"))} /> {t("Tegelijk met vorige")}</label>
      </div>
      {it.flow_kind === "decision" && (
        <div className="stack">
          <h3>{t("Takken")}</h3>
          {it.branches.map((b) => (
            <div className="row" key={`${b.id}:${b.label}:${b.kind}:${b.target_id}`}>
              <Field label={t("Label")}><input className="input" defaultValue={b.label} aria-label={t("Label tak")}
                onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== b.label) void branch(b, { label: v }); }} /></Field>
              <Field label={t("Gaat naar")}><select className="input" value={b.kind} aria-label={t("Doel van {name}", { name: b.label })}
                onChange={(e) => { const kind = e.target.value as FlowBranch["kind"]; void branch(b, kind === "node" ? { kind, target_id: others[0]?.id } : { kind }); }}>
                <option value="next">{t("Doorgaan")}</option><option value="node" disabled={!others.length}>{t("Naar onderdeel")}</option><option value="end">{t("Einde")}</option></select></Field>
              {b.kind === "node" && <Field label={t("Onderdeel")}><select className="input" value={b.target_id ?? ""} aria-label={t("Onderdeel van {name}", { name: b.label })}
                onChange={(e) => void branch(b, { target_id: e.target.value })}>
                {others.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}</select></Field>}
              {b.kind === "end" && <Field label={t("Eindlabel")}><input className="input" defaultValue={b.end_label ?? ""} aria-label={t("Eindlabel van {name}", { name: b.label })}
                onBlur={(e) => { const v = e.target.value.trim(); if (v !== (b.end_label ?? "")) void branch(b, { end_label: v || null }); }} /></Field>}
              <button className="btn btn-quiet btn-sm" aria-label={t("Tak verwijderen: {name}", { name: b.label })}
                onClick={() => act(() => api(`${url}/branches/${b.id}`, { method: "DELETE" }))}>{t("Verwijderen")}</button>
            </div>))}
          <div><button className="btn btn-secondary btn-sm" onClick={() => act(() => api(`${url}/branches`, { method: "POST", body: { label: t("Nieuwe tak"), kind: "next" } }))}>{t("Tak toevoegen")}</button></div>
        </div>)}
      <div className="stack">
        <h3>{t("Pas na")}</h3>
        {!it.depends_on.length && <p className="muted">{t("Wacht op niets.")}</p>}
        {it.depends_on.map((d) => (
          <div className="row" key={d.id}><a href={`#/library/${d.node_id}`}>{d.title}</a>
            <button className="btn btn-quiet btn-sm" aria-label={t("Afhankelijkheid verwijderen: {name}", { name: d.title })}
              onClick={() => act(() => api(`${url}/dependencies/${d.id}`, { method: "DELETE" }))}>{t("Verwijderen")}</button></div>))}
        {picking
          ? <NodePicker exclude={it.id} onClose={() => setPicking(false)}
              onPick={(n) => { setPicking(false); void act(() => api(`${url}/dependencies`, { method: "POST", body: { after_id: n.id } })); }} />
          : <div><button className="btn btn-secondary btn-sm" onClick={() => setPicking(true)}>{t("Pas na toevoegen")}</button></div>}
      </div>
    </div>);
}

// Kies een Proces, Taak of Stap uit de hele kennisbank (ook andere processen en afdelingen) door door te klikken.
function NodePicker({ exclude, onPick, onClose }: { exclude: string; onPick: (n: Item) => void; onClose: () => void }) {
  const t = useT();
  const [stack, setStack] = useState<Item[]>([]);
  const cur = stack[stack.length - 1];
  const list = useApi<Item[]>(cur ? `/v1/nodes?parent=${cur.id}` : "/v1/nodes");
  return (
    <div className="stack picker">
      <div className="row">
        <button className="btn btn-quiet btn-sm" onClick={() => setStack(stack.slice(0, -1))} disabled={!cur}>‹ {t("Terug")}</button>
        <span className="muted">{cur ? cur.title : t("Kennisbank")}</span>
        <button className="btn btn-quiet btn-sm" onClick={onClose}>{t("Annuleren")}</button>
      </div>
      <ErrorNote error={list.error} />
      <div className="list">
        {(list.data ?? []).map((n) => (
          <div key={n.id}>
            <span>{n.title} {n.level && <span className="tag tag-plain">{levelLabel(n.level)}</span>}</span>
            <span className="row">
              {(n.position ?? 0) < 5 && <button className="btn btn-quiet btn-sm" aria-label={t("Open {name}", { name: n.title })} onClick={() => setStack([...stack, n])}>{t("Open")} ›</button>}
              {(n.position ?? 0) >= 3 && n.id !== exclude && <button className="btn btn-primary btn-sm" aria-label={t("Kies {name}", { name: n.title })} onClick={() => onPick(n)}>{t("Kies")}</button>}
            </span>
          </div>))}
        {list.data && !list.data.length && <p className="muted">{t("Niets zichtbaar.")}</p>}
      </div>
    </div>);
}
