// Kennisbank: bladeren, lezen, schrijven (Markdown), voorstel doen, versies publiceren, structuur beheren, review bevestigen.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type Item, type LevelType, type MyRight, type Page, type Source, type Version } from "../api";
import { contentText, Editor, Markdown, toContent } from "../components/editor";
import { Card, ErrorNote, Field, StatusTag } from "../components/ui";
import { go } from "../router";
import { FlowEditor } from "./FlowEditor";
import { PeopleTags } from "../components/People";
import { Visibility } from "./Visibility";
import { useApi } from "../useApi";
import { childOf, flowChild, isOrgWide, levelName, parentOf, topLevel, useMethodology } from "../methodology";


// Vaste ladder (10 dec 2026): Kompas en Afdeling bovenaan, daaronder Proces > Taak > Stap.
// Toevoegen is contextueel: in een afdeling alleen een proces, in een proces alleen een taak, enzovoort.
const nameAt = (types: LevelType[] | null | undefined, pos: number) => types?.find((t) => t.position === pos)?.name ?? "";

function ItemList({ title, items, empty }: { title: string; items: Item[]; empty?: string }) {
  return (
    <Card title={title}>
      {!items.length && <p className="muted">{empty ?? "Nog niets zichtbaar."}</p>}
      <div className="list">{items.map((n) => <a key={n.id} href={`#/library/${n.id}`}>
        <span>{n.title}</span>
        <span className="row">{n.level && <span className="tag tag-plain">{n.level}</span>}<span className="muted">›</span></span></a>)}</div>
    </Card>);
}

export function Library({ id, describe }: { id?: string; describe?: boolean }) {
  const children = useApi<Item[]>(id ? `/v1/nodes?parent=${id}` : "/v1/nodes");
  const types = useApi<LevelType[]>("/v1/library/level-types");
  const due = useApi<(Item & { due_at: string })[]>(id ? null : "/v1/review-due");
  const meth = useMethodology().data;
  const items = children.data ?? [];
  const list = (
    <>
      <ErrorNote error={children.error} />
      {id ? (items.length > 0 && <ItemList title="Onderdelen" items={items} />) : children.data && meth && (
        <>
          <ItemList title={levelName(meth, 1) || "Kompas"} items={items.filter((n) => isOrgWide(meth, n.position ?? 0))}
            empty="Nog geen strategie, missie, visie of bestuursbesluiten." />
          <ItemList title="Afdelingen" items={items.filter((n) => !isOrgWide(meth, n.position ?? 0))} empty="Nog geen afdelingen." />
        </>)}
    </>);
  return (
    <>
      {id ? <PageView key={id + (describe ? "/b" : "")} id={id} describe={describe} onChange={children.reload} list={list} /> : <div className="head"><h1>Kennisbank</h1></div>}
      {!id && !!due.data?.length && (
        <Card title="Review nodig">
          <div className="list">{due.data.map((d) => (
            <a key={d.id} href={`#/library/${d.id}`}><span>{d.title}</span><span className="tag tag-revise">verlopen</span></a>))}</div>
        </Card>
      )}
      {!id && list}
      {!id && meth?.levels && <NewNode parent={null} position={0} level={meth.levels?.find((l) => l.org_wide)?.position} types={types.data} onDone={children.reload} />}
      {!id && meth?.levels && <NewNode parent={null} position={0} level={topLevel(meth)} types={types.data} onDone={children.reload} />}
    </>
  );
}

type Tab = "inhoud" | "versies" | "bronnen" | "zichtbaarheid" | "instellingen";
function PageView({ id, describe, onChange, list }: { id: string; describe?: boolean; onChange: () => void; list: ReactNode }) {
  const page = useApi<Page>(`/v1/nodes/${id}`);
  const me = useApi<MyRight>(`/v1/library/nodes/${id}/me`);
  const meth = useMethodology().data;
  const [tick, setTick] = useState(0);
  const [tab, setTab] = useState<Tab>("inhoud");
  const p = page.data;
  const own = !!me.data?.own;
  const reload = () => { page.reload(); setTick((t) => t + 1); };
  const tabs: [Tab, string][] = [["inhoud", "Inhoud"], ["versies", "Versies"], ["bronnen", "Bronnen"], ["zichtbaarheid", "Zichtbaarheid"], ["instellingen", "Instellingen"]];
  return (
    <>
      <ErrorNote error={page.error} />
      {p && (
        <>
          <Breadcrumb page={p} />
          <div className="head">
            <h1>{p.title}</h1>
            <div className="row">
              {p.version ? <span className="tag tag-ok">v{p.version} goedgekeurd</span> : <span className="tag tag-line">nog niet goedgekeurd</span>}
              {p.people ? <PeopleTags people={p.people} /> : p.owner && <span className="tag tag-plain">eigenaar: {p.owner}</span>}
            </div>
          </div>
          {/* Eigenaren beheren in tabbladen; wie alleen leest of bijdraagt ziet alleen de inhoud. */}
          {own && <nav className="tabs" aria-label="Pagina">{tabs.map(([k, label]) =>
            <button key={k} className="tab" aria-current={tab === k ? "page" : undefined} onClick={() => setTab(k)}>{label}</button>)}</nav>}
        </>
      )}
      {(!own || tab === "inhoud") && (
        <>
          {p && (p.version ? <div className="card"><Markdown text={contentText(p.content)} /></div> : <p className="muted">Er is nog geen goedgekeurde versie.</p>)}
          {p && me.data && (me.data.own || me.data.contribute) && <Write key={tick} id={id} own={me.data.own} published={contentText(p.content)} onSaved={reload}
            describe={describe && !p.version && tick === 0 ? levelName(meth, p.position ?? 0).toLowerCase() : undefined} />}
          {p && !own && <Sources id={id} sources={p.sources ?? []} own={false} onChange={reload} />}
          {p && flowChild(meth, p.position ?? 0) ? <FlowEditor key={`f${tick}`} id={id} /> : list}
          {own && p && <NewNode parent={id} position={p.position ?? 0} onDone={onChange} />}
        </>
      )}
      {own && p && tab === "versies" && <Versions key={`v${tick}`} id={id} onPublished={reload} />}
      {own && p && tab === "bronnen" && <Sources id={id} sources={p.sources ?? []} own onChange={reload} />}
      {own && p && tab === "zichtbaarheid" && <Visibility id={id} inline onSaved={reload} />}
      {own && p && tab === "instellingen" && <NodeSettings id={id} inline onSaved={reload} />}
    </>
  );
}

// Kruimelpad: waar je bent (bijv. Kast: Sales / Proces: Offerte / Taak: Offerte maken). Elke stap is klikbaar.
function Breadcrumb({ page }: { page: Page }) {
  const trail = page.trail ?? [];
  return (
    <nav className="crumbs" aria-label="Waar je bent">
      <a href="#/library">Kennisbank</a>
      {trail.map((c, i) => i < trail.length - 1
        ? <span key={c.id}><a href={`#/library/${c.id}`}><span className="crumb-level">{c.level}</span> {c.title}</a></span>
        : <span key={c.id} className="cur" aria-current="page"><span className="crumb-level">{c.level}</span> {c.title}</span>)}
    </nav>);
}

// Schrijven: eigenaar bewaart een concept of publiceert direct; bijdrager dient een voorstel in.
// describe: vanuit een gat in het processchema meteen open als "Beschrijf deze taak/stap".
function Write({ id, own, published, onSaved, describe }: { id: string; own: boolean; published: string; onSaved: () => void; describe?: string }) {
  const versions = useApi<Version[]>(own ? `/v1/library/nodes/${id}/versions` : null);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const draft = versions.data?.find((v) => v.status === "draft" || v.status === "proposed");
  const start = () => { setValue(draft ? contentText(draft.content) : published); setMsg(null); setOpen(true); };
  const ready = !own || !!versions.data;
  useEffect(() => { if (describe && ready) { start(); setTimeout(() => card.current?.scrollIntoView({ block: "center" }), 50); } }, [describe, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return (
    <div className="row">
      <button className="btn btn-secondary" onClick={start}>{own ? (draft ? `Verder met concept v${draft.version}` : "Bewerken") : "Wijziging voorstellen"}</button>
      {msg && <span className="notice">{msg}</span>}
    </div>);
  const save = async (publish: boolean) => {
    setError(null);
    try {
      const v = await api<{ version: number }>(`/v1/library/nodes/${id}/versions`,
        { method: "POST", body: { content: toContent(value), status: own ? "draft" : "proposed" } });
      if (publish) await api(`/v1/nodes/${id}/versions/${v.version}/publish`, { method: "POST" });
      setMsg(publish ? `v${v.version} gepubliceerd.` : own ? `Concept v${v.version} bewaard.` : `Voorstel v${v.version} ingediend. De eigenaar keurt het goed.`);
      setOpen(false); onSaved();
    } catch (e) { setError(e as Error); }
  };
  return (
    <div ref={card}><Card title={describe ? `Beschrijf deze ${describe}` : own ? "Bewerken" : "Wijziging voorstellen"}>
      <ErrorNote error={error} />
      <Editor value={value} onChange={setValue} />
      <div className="row">
        {own && <button className="btn btn-primary" disabled={!value.trim()} onClick={() => save(true)}>Publiceren</button>}
        <button className={own ? "btn btn-secondary" : "btn btn-primary"} disabled={!value.trim()} onClick={() => save(false)}>
          {own ? "Bewaren als concept" : "Voorstel indienen"}</button>
        <button className="btn btn-quiet" onClick={() => setOpen(false)}>Annuleren</button>
      </div>
    </Card></div>
  );
}

type Node = { id: string; title: string; parent_id: string | null; level_type_id: string };
type Owned = { id: string; title: string; parent_id: string | null; position: number };

// Eigenaar: hernoemen, verplaatsen (alleen naar een plek die bij de ladder past) en verwijderen.
function NodeSettings({ id, inline, onSaved }: { id: string; inline?: boolean; onSaved: () => void }) {
  const [open, setOpen] = useState(!!inline);
  const node = useApi<Node>(open ? `/v1/library/nodes/${id}` : null);
  const owned = useApi<Owned[]>(open ? "/v1/library/owned-nodes" : null);
  const types = useApi<LevelType[]>(open ? "/v1/library/level-types" : null);
  const meth = useMethodology().data;
  const [form, setForm] = useState<{ title: string; parent: string } | null>(null);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  if (!open) return <div><button className="btn btn-quiet" onClick={() => setOpen(true)}>Instellingen</button></div>;
  const n = node.data;
  const f = form ?? (n ? { title: n.title, parent: n.parent_id ?? "" } : null);
  const pos = types.data?.find((t) => t.id === n?.level_type_id)?.position ?? 0;
  // Pad per knoop en alle onderliggende knopen van deze knoop (daar kan hij niet naartoe).
  const byId = new Map((owned.data ?? []).map((o) => [o.id, o]));
  const path = (o: Owned): string => { const up = o.parent_id && byId.get(o.parent_id); return up ? `${path(up)} / ${o.title}` : o.title; };
  const below = (o: Owned): boolean => o.id === id || (!!o.parent_id && !!byId.get(o.parent_id) && below(byId.get(o.parent_id)!));
  const targets = (owned.data ?? []).filter((o) => !below(o) && o.position === parentOf(meth, pos)).map((o) => ({ id: o.id, label: path(o) })).sort((a, b) => a.label.localeCompare(b.label, "nl"));
  const save = async () => {
    if (!f || !n) return;
    setError(null);
    try {
      await api(`/v1/library/nodes/${id}`, { method: "PATCH", body: { title: f.title,
        ...((f.parent || null) !== n.parent_id ? { parent_id: f.parent || null } : {}) } });
      setForm(null); if (!inline) setOpen(false); onSaved();
    } catch (e) { setError(e as Error); }
  };
  const remove = async () => {
    try { await api(`/v1/library/nodes/${id}`, { method: "DELETE" }); go(n?.parent_id ? `library/${n.parent_id}` : "library"); }
    catch (e) { setError(e as Error); }
  };
  return (
    <Card title="Instellingen">
      <ErrorNote error={error ?? node.error} />
      {f && (
        <div className="stack">
          <Field label="Titel"><input className="input" value={f.title} onChange={(e) => setForm({ ...f, title: e.target.value })} /></Field>
          <Field label="Laag"><input className="input" value={types.data?.find((t) => t.position === pos)?.name ?? ""} disabled /></Field>
          <Field label="Valt onder"><select className="input" value={f.parent} onChange={(e) => setForm({ ...f, parent: e.target.value })}>
            {(isOrgWide(meth, pos) || pos === topLevel(meth)) && <option value="">Bovenaan</option>}
            {targets.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></Field>
          <div className="row">
            <button className="btn btn-primary" disabled={!f.title.trim()} onClick={save}>Opslaan</button>
            <button className="btn btn-quiet" onClick={() => { setForm(null); if (!inline) setOpen(false); }}>Annuleren</button>
            <span className="spacer" />
            {sure ? <><span className="muted">Ook alles hieronder wordt verwijderd.</span>
              <button className="btn btn-sm btn-primary" onClick={remove}>Definitief verwijderen</button>
              <button className="btn btn-sm btn-quiet" onClick={() => setSure(false)}>Nee</button></>
              : <button className="btn btn-sm btn-quiet" onClick={() => setSure(true)}>Verwijderen</button>}
          </div>
        </div>
      )}
    </Card>
  );
}

function Versions({ id, onPublished }: { id: string; onPublished: () => void }) {
  const versions = useApi<Version[]>(`/v1/library/nodes/${id}/versions`);
  const [error, setError] = useState<Error | null>(null);
  const act = async (path: string) => {
    try { await api(path, { method: "POST" }); versions.reload(); onPublished(); } catch (e) { setError(e as Error); }
  };
  return (
    <Card title="Versies" actions={<button className="btn btn-sm btn-quiet" onClick={() => act(`/v1/nodes/${id}/review`)}>Review bevestigen</button>}>
      <ErrorNote error={error} />
      {!versions.data?.length && <p className="muted">Nog geen versies.</p>}
      <table><tbody>{versions.data?.map((v) => (
        <tr key={v.version}>
          <td className="mono">v{v.version}</td><td><StatusTag status={v.status} /></td>
          <td className="muted">{v.created_by ?? "onbekend"} · {new Date(v.created_at).toLocaleDateString("nl-NL")}</td>
          <td className="muted">{v.status === "rejected" ? v.review_note : v.note}</td>
          <td style={{ textAlign: "right" }}>{v.status === "proposed"
            ? <a className="btn btn-sm btn-primary" href={`#/proposals/${id}/${v.version}`}>Beoordelen</a>
            : v.status === "draft" &&
            <button className="btn btn-sm btn-primary" onClick={() => act(`/v1/nodes/${id}/versions/${v.version}/publish`)}>Publiceren</button>}</td>
        </tr>))}</tbody></table>
    </Card>
  );
}

// Toevoegen volgt de ladder. Bovenaan: een stuk van de hele organisatie (strategie, missie, visie, bestuursbesluit) of een afdeling
// (afdeling). Daaronder altijd precies de volgende laag, zonder keuze: de API kiest die zelf.
function NewNode({ parent, position, level, types: given, onDone }: { parent: string | null; position: number; level?: number; types?: LevelType[] | null; onDone: () => void }) {
  const fetched = useApi<LevelType[]>(given ? null : "/v1/library/level-types");
  const types = given ?? fetched.data;
  const depts = useApi<{ id: string; name: string }[]>(parent ? null : "/v1/library/owned-departments");
  const [title, setTitle] = useState("");
  const meth = useMethodology().data;
  const [topSel, setTop] = useState<number | null>(null);
  const noDepts = !parent && !!depts.data && !depts.data.length;
  const orgFirst = meth?.levels?.find((l) => l.org_wide)?.position;
  const top = level ?? topSel ?? (noDepts ? orgFirst : topLevel(meth));
  const [dept, setDept] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  if (!types?.length) return null;
  const next = parent ? childOf(meth, position) : top;
  if (!meth || next === undefined) return null;
  if (parent && isOrgWide(meth, position)) return null;   // onder een stuk van de hele organisatie en onder de laagste laag kan niets
  const label = nameAt(types, next);
  const orgNext = !parent && isOrgWide(meth, next);
  if (!parent && !depts.data) return null;
  const create = async () => {
    if (busy || !title.trim()) return;
    setBusy(true); setError(null); setAdded(null);
    try {
      const d = dept || depts.data?.[0]?.id;
      const n = await api<Item>("/v1/library/nodes", { method: "POST", body: { parent_id: parent, title,
        ...(parent ? {} : { level_type_id: types.find((t) => t.position === next)!.id,
          department_id: orgNext ? undefined : d }) } });
      setTitle(""); setAdded(n.title ?? title); onDone();
    } catch (e) { setError(e as Error); }
    finally { setBusy(false); }
  };
  return (
    <Card title={`${label} toevoegen`}>
      <ErrorNote error={error} />
      <form className="row" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        {!parent && level === undefined && <Field label="Soort"><select className="input" value={next} onChange={(e) => setTop(Number(e.target.value))}>
          {meth.levels.filter((l) => l.org_wide || l.position === topLevel(meth)).sort((a, b) => b.position - a.position).map((l) =>
            <option key={l.position} value={l.position}>{l.name} {l.org_wide ? "(strategie, missie, visie, besluit)" : "(afdeling)"}</option>)}</select></Field>}
        {!parent && !orgNext && noDepts && <p className="muted">Je bent nog geen eigenaar in een afdeling. Een beheerder geeft je de rol Eigenaar onder Gebruikers.</p>}
        {!parent && !orgNext && !noDepts && <Field label="Afdeling"><select className="input" value={dept} onChange={(e) => setDept(e.target.value)}>
          {depts.data!.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>}
        <Field label="Titel"><input className="input" value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} /></Field>
        <button type="submit" className="btn btn-primary" disabled={!title.trim() || busy || (!parent && !orgNext && noDepts)}>{busy ? "Bezig…" : "Toevoegen"}</button>
      </form>
      {added && <p className="muted" role="status">“{added}” is toegevoegd.</p>}
    </Card>
  );
}

// Externe bronnen: verwijzingen naar PIM, DAM, brandbank, HR- of legal-systeem. Inhoud blijft in dat systeem.
function Sources({ id, sources, own, onChange }: { id: string; sources: Source[]; own: boolean; onChange: () => void }) {
  const list = useApi<(Source & { id: string })[]>(own ? `/v1/library/nodes/${id}/sources` : null);
  const [f, setF] = useState({ system: "", label: "", ref: "" });
  const [error, setError] = useState<Error | null>(null);
  const items = own ? list.data ?? [] : sources;
  if (!own && !items.length) return null;
  const act = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); list.reload(); onChange(); } catch (e) { setError(e as Error); } };
  return (
    <Card title="Externe bronnen">
      <ErrorNote error={error ?? list.error} />
      {own && !items.length && <p className="muted">Verwijs naar kennis die in een ander systeem staat (bijv. PIM, DAM of brandbank). NordStyr slaat die inhoud niet op; de AI krijgt de verwijzing mee.</p>}
      <div className="list">{items.map((s, i) => (
        <div key={s.id ?? i} className="row"><a href={s.ref} target="_blank" rel="noreferrer">{s.label}</a>
          <span className="tag tag-plain">{s.system}</span><span className="spacer" />
          {own && s.id && <button className="btn btn-sm btn-quiet" onClick={() => act(() => api(`/v1/library/nodes/${id}/sources/${s.id}`, { method: "DELETE" }))}>Verwijderen</button>}</div>))}</div>
      {own && <div className="row">
        <input className="input" aria-label="Systeem" placeholder="Systeem (bijv. Akeneo)" value={f.system} onChange={(e) => setF({ ...f, system: e.target.value })} />
        <input className="input" aria-label="Omschrijving" placeholder="Omschrijving" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />
        <input className="input" aria-label="Link" placeholder="https://..." value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} />
        <button className="btn btn-secondary" disabled={!f.system.trim() || !f.label.trim() || !f.ref.trim()} onClick={() => act(async () => {
          await api(`/v1/library/nodes/${id}/sources`, { method: "POST", body: { adapter: "link", ...f } }); setF({ system: "", label: "", ref: "" });
        })}>Toevoegen</button></div>}
    </Card>
  );
}
