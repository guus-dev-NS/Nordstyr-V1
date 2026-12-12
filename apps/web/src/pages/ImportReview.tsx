// Importvoorstel met boom: het taalmodel splitste een document in Proces > Taak > Stap met volgorde en beslispunten.
// De eigenaar bekijkt de boom en het schema, haalt onderdelen weg of past titels aan, en keurt alles in één keer goed.
// Niets staat in de kennisbank tot dat moment (gov_library.apply_import).
import { lazy, Suspense, useMemo, useState } from "react";
import { api, type FlowItem } from "../api";
import { Markdown } from "../components/editor";
import { Card, ErrorNote } from "../components/ui";
import { levelName, useMethodology } from "../methodology";
import { go } from "../router";
import { useT } from "../i18n";
import { useApi } from "../useApi";

const ProcessFlow = lazy(() => import("../components/ProcessFlow"));

type Branch = { label: string; kind: "next" | "node" | "end"; target?: string; end_label?: string };
type TNode = { key: string; title: string; text?: string; kind?: "task" | "decision"; lane?: "main" | "side"; parallel?: boolean;
  branches?: Branch[]; depends_on?: string[]; children?: TNode[] };
type Tree = { nodes: TNode[]; open_questions: string[] };
type Proposal = { id: string; parent_id: string; parent_title: string; title: string; status: "proposed" | "applied" | "rejected";
  note: string | null; review_note: string | null; file_name: string | null; root_ids: string[] | null; can_decide: boolean;
  tree: Tree; tasks: number; decisions: number; steps: number };

/** Boom zonder uitgevinkte onderdelen en met aangepaste titels. */
function prune(ns: TNode[], off: Set<string>, titles: Record<string, string>): TNode[] {
  return ns.filter((n) => !off.has(n.key)).map((n) => ({ ...n, title: (titles[n.key] ?? n.title).trim() || n.title,
    ...(n.children ? { children: prune(n.children, off, titles) } : {}) }));
}
/** Takenlijst (laag onder het proces) als FlowItems, zodat het schema hetzelfde tekent als straks in de kennisbank. */
function asFlow(tasks: TNode[]): FlowItem[] {
  const title = new Map(tasks.map((t) => [t.key, t.title]));
  return tasks.map((t) => ({ id: t.key, title: t.title, flow_kind: t.kind ?? "task", flow_lane: t.lane ?? "main", flow_parallel: !!t.parallel,
    readiness: t.text?.trim() ? "waiting" : "gap",
    depends_on: (t.depends_on ?? []).filter((d) => title.has(d)).map((d) => ({ id: `${t.key}>${d}`, node_id: d, title: title.get(d)! })),
    branches: t.kind === "decision" ? (t.branches ?? []).map((b, i) => {
      const target = b.kind === "node" && b.target && title.has(b.target) ? b.target : null;
      return { id: `${t.key}#${i}`, label: b.label, kind: target ? "node" : b.kind === "end" ? "end" : "next", target_id: target, end_label: b.end_label ?? null };
    }) : [] }));
}

export function ImportReview({ id }: { id: string }) {
  const t = useT();
  const p = useApi<Proposal>(`/v1/library/import-proposals/${id}`);
  const method = useMethodology().data;
  const [off, setOff] = useState<Set<string>>(new Set());
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [schema, setSchema] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const tree = useMemo(() => p.data ? prune(p.data.tree.nodes, off, titles) : [], [p.data, off, titles]);
  // Onder een afdeling is de bovenste knoop het proces; onder een proces zijn het meteen de taken.
  const proc = tree.length === 1 && tree[0].children && !tree[0].kind ? tree[0] : null;
  const tasks = proc ? proc.children ?? [] : tree;
  const flow = useMemo(() => asFlow(tasks), [tasks]);
  const all = useMemo(() => { const m = new Map<string, string>(); const walk = (ns: TNode[]) => ns.forEach((n) => { m.set(n.key, n.title); walk(n.children ?? []); });
    walk(p.data?.tree.nodes ?? []); return m; }, [p.data]);

  if (!p.data) return <><ErrorNote error={p.error} />{!p.error && <p className="muted" role="status">{t("Laden…")}</p>}</>;
  const d = p.data;
  const editable = d.can_decide && d.status === "proposed";
  const toggle = (k: string) => setOff((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  const apply = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api<{ root_ids: string[] }>(`/v1/library/import-proposals/${id}/apply`, { method: "POST",
        body: { tree: { nodes: tree, open_questions: d.tree.open_questions } } });
      go(`library/${r.root_ids[0] ?? d.parent_id}`);
    } catch (e) { setError(e as Error); } finally { setBusy(false); }
  };
  const reject = async () => {
    setBusy(true); setError(null);
    try { await api(`/v1/library/import-proposals/${id}/reject`, { method: "POST", body: { reason } }); go("proposals"); }
    catch (e) { setError(e as Error); } finally { setBusy(false); }
  };

  const row = (n: TNode, depth: number, i: number) => {
    const isOff = off.has(n.key);
    const branchText = (b: Branch) => b.kind === "node" && b.target ? all.get(b.target) ?? t("doorgaan") : b.kind === "end" ? `${t("einde")}${b.end_label ? `: ${b.end_label}` : ""}` : t("doorgaan");
    return (
      <li key={n.key} className={`flow-item${n.kind === "decision" ? " dec" : ""}${n.lane === "side" || depth > 0 ? " side" : ""}`}>
        <div className="flow-main">
          {editable && <input type="checkbox" checked={!isOff} onChange={() => toggle(n.key)} aria-label={t("{title} meenemen", { title: n.title })} />}
          <span className="flow-no">{depth === 0 ? i + 1 : `${i + 1}.`}</span>
          {editable && !isOff
            ? <input className="input flow-title" value={titles[n.key] ?? n.title} aria-label={t("Titel")}
                onChange={(e) => setTitles((s) => ({ ...s, [n.key]: e.target.value }))} />
            : <span className={`flow-title${isOff ? " muted" : ""}`}>{n.kind === "decision" && "◇ "}{isOff ? <s>{n.title}</s> : n.title}</span>}
          {n.kind === "decision" && <span className="tag tag-plain">{t("beslispunt")}</span>}
          {n.lane === "side" && <span className="tag tag-line">{t("zijtak")}</span>}
          {n.parallel && <span className="tag tag-line">{t("tegelijk")}</span>}
          {!n.text?.trim() && <span className="tag tag-revise">{t("nog te beschrijven")}</span>}
          {n.text?.trim() && <button className="btn btn-sm btn-quiet flow-actions" onClick={() => setOpen(open === n.key ? null : n.key)}>
            {open === n.key ? t("Verberg inhoud") : t("Inhoud")}</button>}
        </div>
        {!isOff && (n.branches?.length || n.depends_on?.length) ? <div className="flow-sub muted">
          {n.branches?.map((b) => <span key={b.label}>{b.label} → {branchText(b)}</span>)}
          {n.depends_on?.map((k) => <span key={k}>{t("pas na {name}", { name: all.get(k) ?? k })}</span>)}
        </div> : null}
        {open === n.key && n.text && <div className="flow-opts"><Markdown text={n.text} /></div>}
        {!isOff && n.children?.length ? <ol className="flow">{n.children.map((c, j) => row(c, depth + 1, j))}</ol> : null}
      </li>);
  };

  return (
    <>
      <div className="crumbs"><a href="#/proposals">{t("Voorstellen")}</a><span className="cur">{t("Import {title}", { title: d.title })}</span></div>
      <div className="head"><h1>{t("{title} · importvoorstel", { title: d.title })}</h1></div>
      <ErrorNote error={error ?? p.error} />
      {d.status === "applied" && <div className="notice">{t("Goedgekeurd en aangemaakt.")}{" "}
        {d.root_ids?.[0] && <a href={`#/library/${d.root_ids[0]}`}>{t("Naar het proces")}</a>}</div>}
      {d.status === "rejected" && <div className="notice">{t("Afgewezen: {reason}", { reason: d.review_note ?? "" })}</div>}
      <Card title={t("Komt onder {name}", { name: d.parent_title })}>
        <p className="muted">{d.note}. {t("{tasks} taken, {decisions} beslispunten, {steps} stappen.", { tasks: d.tasks, decisions: d.decisions, steps: d.steps })}
          {editable && ` ${t("Vink uit wat niet klopt of pas titels aan; de rest komt in één keer in de kennisbank.")}`}</p>
        {proc && <div className="flow-item">
          <div className="flow-main">
            {editable ? <input className="input flow-title" value={titles[proc.key] ?? proc.title} aria-label={t("Titel proces")}
              onChange={(e) => setTitles((s) => ({ ...s, [proc.key]: e.target.value }))} /> : <strong className="flow-title">{proc.title}</strong>}
            <span className="tag tag-plain">{t("proces")}</span>
            <button className="btn btn-sm btn-quiet flow-actions" onClick={() => setOpen(open === proc.key ? null : proc.key)}>
              {open === proc.key ? t("Verberg inhoud") : t("Inhoud")}</button>
          </div>
          {open === proc.key && proc.text && <div className="flow-opts"><Markdown text={proc.text} /></div>}
        </div>}
        <ol className="flow">{(proc ? d.tree.nodes[0].children ?? [] : d.tree.nodes).map((n, i) => row(n, 0, i))}</ol>
        <div className="row"><button className="btn btn-sm btn-secondary" onClick={() => setSchema(!schema)} aria-expanded={schema}>
          {schema ? t("Verberg schema") : t("Toon schema")}</button></div>
        {schema && <Suspense fallback={<p className="muted">{t("Schema laden…")}</p>}>
          <ProcessFlow items={flow} title={proc?.title ?? d.title} noun={levelName(method, 4).toLowerCase() || t("taak")} preview /></Suspense>}
      </Card>
      {d.tree.open_questions.length > 0 && <Card title={t("Open vragen uit het document")}>
        <ul>{d.tree.open_questions.map((q) => <li key={q}>{q}</li>)}</ul></Card>}
      {editable && <Card title={t("Beoordelen")}>
        {rejecting ? <div className="stack">
          <textarea className="input" placeholder={t("Waarom wijs je dit af? De indiener ziet deze reden.")} value={reason}
            onChange={(e) => setReason(e.target.value)} aria-label={t("Reden")} />
          <div className="row">
            <button className="btn btn-primary" disabled={busy || !reason.trim()} onClick={reject}>{t("Afwijzen")}</button>
            <button className="btn btn-quiet" onClick={() => setRejecting(false)}>{t("Annuleren")}</button>
          </div></div>
          : <div className="row">
            <button className="btn btn-primary" disabled={busy || tree.length === 0} onClick={apply}>{busy ? t("Bezig…") : t("Goedkeuren en aanmaken")}</button>
            <button className="btn btn-secondary" onClick={() => setRejecting(true)}>{t("Afwijzen…")}</button>
          </div>}
      </Card>}
    </>
  );
}
