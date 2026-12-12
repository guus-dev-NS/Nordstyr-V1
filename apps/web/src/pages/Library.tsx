// Kennisbank: bladeren, lezen, schrijven (Markdown), voorstel doen, versies publiceren, structuur beheren, review bevestigen.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type Item, type LevelType, type MyRight, type Page, type Source, type Version } from "../api";
import { contentText, Editor, Markdown, toContent } from "../components/editor";
import { Card, DataTable, ErrorNote, Field, PageHead, StatusTag, Tabs } from "../components/ui";
import { go } from "../router";
import { FlowEditor } from "./FlowEditor";
import { ago, ItemStatus, ItemTable } from "../components/ItemTable";
import { PeopleTags } from "../components/People";
import { Visibility } from "./Visibility";
import { fmtDateNum, N, useT } from "../i18n";
import { useApi } from "../useApi";
import { type Methodology, levelLabel, childOf, flowChild, isOrgWide, levelName, parentOf, topLevel, useMethodology } from "../methodology";


// Vaste ladder (10 dec 2026): Kompas en Afdeling bovenaan, daaronder Proces > Taak > Stap.
// Toevoegen is contextueel: in een afdeling alleen een proces, in een proces alleen een taak, enzovoort.
// Eén plek voor de lagen-aanroep (modulariteitstest telt kennisbank-aanroepen per bestand).
const LEVEL_TYPES = "/v1/library/level-types";
const NODES_API = "/v1/library/nodes";
const DEPTS_API = "/v1/library/owned-departments";
const nameAt = (types: LevelType[] | null | undefined, pos: number) => levelLabel(types?.find((lt) => lt.position === pos)?.name ?? "");

export function Library({ id, describe }: { id?: string; describe?: boolean }) {
  const t = useT();
  const children = useApi<Item[]>(id ? `/v1/nodes?parent=${id}` : "/v1/nodes");
  const types = useApi<LevelType[]>(LEVEL_TYPES);
  const due = useApi<(Item & { due_at: string })[]>(id ? null : "/v1/review-due");
  const meth = useMethodology().data;
  const items = children.data ?? [];
  const list = (
    <>
      <ErrorNote error={children.error} />
      {id ? (items.length > 0 && <Parts items={items} />) : children.data && <RootView items={items} meth={meth} />}
    </>);
  return (
    <>
      {id ? <PageView key={id + (describe ? "/b" : "")} id={id} describe={describe} onChange={children.reload} list={list} /> : <PageHead title={t("Kennisbank")} actions={meth?.levels && <AddMenu meth={meth} types={types.data} onDone={children.reload} />} />}
      {!id && !!due.data?.length && (
        <Card title={t("Review nodig")}>
          <div className="list">{due.data.map((d) => (
            <a key={d.id} href={`#/library/${d.id}`}><span>{d.title}</span><span className="tag tag-revise">{t("verlopen")}</span></a>))}</div>
        </Card>
      )}
      {!id && list}
    </>
  );
}

type Tab = "inhoud" | "versies" | "bronnen" | "zichtbaarheid" | "instellingen";
const TABS: { key: Tab; label: string }[] = [{ key: "inhoud", label: N("Inhoud") }, { key: "versies", label: N("Versies") }, { key: "bronnen", label: N("Bronnen") },
  { key: "zichtbaarheid", label: N("Zichtbaarheid") }, { key: "instellingen", label: N("Instellingen") }];

// Kennisbank-start: uitklapbare boom (standaard) of platte lijst met zoeken en filters.
function TreeRows({ items, depth, meth }: { items: Item[]; depth: number; meth?: Methodology | null }) {
  return <>{items.map((i) => <TreeRow key={i.id} item={i} depth={depth} meth={meth} />)}</>;
}
function TreeRow({ item, depth, meth }: { item: Item; depth: number; meth?: Methodology | null }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const leaf = !!meth?.levels && item.position !== undefined && childOf(meth, item.position) === undefined;
  const kids = useApi<Item[]>(open ? `/v1/nodes?parent=${item.id}` : null);
  return (
    <>
      <div className="tree-row" style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", paddingLeft: 8 + depth * 22 }}>
        {leaf ? <span className="tree-gap" /> : <button type="button" className="tree-toggle" aria-expanded={open} aria-label={t(open ? "Klap in: {title}" : "Klap uit: {title}", { title: item.title })} onClick={() => setOpen(!open)}>{open ? "▾" : "▸"}</button>}
        <a href={`#/library/${item.id}`}><strong>{item.title}</strong></a>
        {item.level && <span className="tag tag-plain">{levelLabel(item.level)}</span>}
        <span style={{ marginLeft: "auto" }}><ItemStatus item={item} /></span>
      </div>
      {open && (kids.data
        ? kids.data.length ? <TreeRows items={kids.data} depth={depth + 1} meth={meth} /> : <p className="muted" style={{ paddingLeft: 8 + (depth + 1) * 22 }}>{t("Nog geen onderdelen.")}</p>
        : <p className="muted" style={{ paddingLeft: 8 + (depth + 1) * 22 }}>{t("Laden…")}</p>)}
    </>);
}
function RootView({ items, meth }: { items: Item[]; meth?: Methodology | null }) {
  const t = useT();
  const [view, setView] = useState<"boom" | "lijst">("boom");
  if (!items.length) return <ItemTable items={items} empty={t("Nog niets in de kennisbank.")} />;
  return (
    <section className="stack">
      <Tabs label="Weergave" tabs={[{ key: "boom", label: t("Boom") }, { key: "lijst", label: t("Lijst") }]} active={view} onSelect={(k) => setView(k as "boom" | "lijst")} />
      {view === "lijst" ? <ItemTable items={items} /> : <div className="card"><TreeRows items={items} depth={0} meth={meth} /></div>}
    </section>);
}

// Onderdelen van een pagina als tabel (zelfde DataTable als overal).
function Parts({ items }: { items: Item[] }) {
  const t = useT();
  return (
    <section className="stack">
      <h2>{t("Onderdelen")} <span className="count">{items.length}</span></h2>
      <DataTable label="Onderdelen" rows={items} rowKey={(i) => i.id} searchText={(i) => i.title}
        columns={[
          { key: "t", header: t("Titel"), render: (i) => <a href={`#/library/${i.id}`}><strong>{i.title}</strong></a> },
          { key: "l", header: t("Niveau"), render: (i) => i.level ? <span className="tag tag-plain">{levelLabel(i.level)}</span> : "–" },
          { key: "s", header: t("Status"), render: (i) => <ItemStatus item={i} /> },
          { key: "o", header: t("Eigenaar"), render: (i) => i.owner ?? <span className="muted">–</span> },
          { key: "u", header: t("Bijgewerkt"), render: (i) => <span className="muted">{ago(i.updated_at)}</span> },
        ]} />
    </section>);
}

function PageView({ id, describe, onChange, list }: { id: string; describe?: boolean; onChange: () => void; list: ReactNode }) {
  const t = useT();
  const page = useApi<Page>(`/v1/nodes/${id}`);
  const me = useApi<MyRight>(`/v1/library/nodes/${id}/me`);
  const types = useApi<LevelType[]>(LEVEL_TYPES);
  const meth = useMethodology().data;
  const [tick, setTick] = useState(0);
  const [tab, setTab] = useState<Tab>("inhoud");
  const [writing, setWriting] = useState(false);
  const [adding, setAdding] = useState(false);
  const p = page.data;
  const own = !!me.data?.own;
  const canWrite = !!me.data && (me.data.own || me.data.contribute);
  const pos = p?.position ?? 0;
  const nextPos = own && p && meth && !isOrgWide(meth, pos) ? childOf(meth, pos) : undefined;
  const reload = () => { page.reload(); setTick((lt) => lt + 1); };
  const toInhoud = (fn: () => void) => () => { setTab("inhoud"); fn(); };
  return (
    <>
      <ErrorNote error={page.error} />
      {p && (
        <>
          <PageHead title={p.title} actions={<>
            {canWrite && <button className="btn btn-secondary" onClick={toInhoud(() => setWriting(true))}>{own ? t("Bewerken") : t("Voorstel doen")}</button>}
            {nextPos !== undefined && <button className="btn btn-primary" onClick={toInhoud(() => setAdding(true))}>+ {nameAt(types.data, nextPos)}</button>}
          </>} />
          <div className="row">
            <ItemStatus item={{ id: p.id, title: p.title, status: p.version ? "published" : "draft", version: p.version }} />
            {p.level && <span className="tag tag-plain">{levelLabel(p.level)}</span>}
            {p.people ? <PeopleTags people={p.people} /> : p.owner && <span className="tag tag-plain">{t("eigenaar: {name}", { name: p.owner })}</span>}
          </div>
          {/* Eigenaren beheren in tabbladen; wie alleen leest of bijdraagt ziet alleen de inhoud. */}
          {own && <Tabs label="Pagina" tabs={TABS.map((x) => ({ ...x, label: t(x.label) }))} active={tab} onSelect={(k) => setTab(k as Tab)} />}
        </>
      )}
      {(!own || tab === "inhoud") && (
        <>
          {p && flowChild(meth, pos) ? <FlowEditor key={`f${tick}`} id={id} /> : list}
          {p && (p.version ? <div className="card"><Markdown text={contentText(p.content)} /></div> : <p className="muted">{t("Er is nog geen goedgekeurde versie.")}</p>)}
          {p && canWrite && <Write key={tick} id={id} own={own} published={contentText(p.content)} onSaved={reload} open={writing} setOpen={setWriting}
            describe={describe && !p.version && tick === 0 ? levelName(meth, pos).toLowerCase() : undefined} />}
          {p && !own && <Sources id={id} sources={p.sources ?? []} own={false} onChange={reload} />}
          {own && p && <NewNode parent={id} position={pos} onDone={onChange} open={adding} setOpen={setAdding} />}
        </>
      )}
      {own && p && tab === "versies" && <Versions key={`v${tick}`} id={id} onPublished={reload} />}
      {own && p && tab === "bronnen" && <Sources id={id} sources={p.sources ?? []} own onChange={reload} />}
      {own && p && tab === "zichtbaarheid" && <Visibility id={id} inline onSaved={reload} />}
      {own && p && tab === "instellingen" && <NodeSettings id={id} inline onSaved={reload} />}
    </>
  );
}

// Schrijven: eigenaar bewaart een concept of publiceert direct; bijdrager dient een voorstel in.
// describe: vanuit een gat in het processchema meteen open als "Beschrijf deze taak/stap".
function Write({ id, own, published, onSaved, describe, open, setOpen }: { id: string; own: boolean; published: string; onSaved: () => void; describe?: string; open: boolean; setOpen: (v: boolean) => void }) {
  const t = useT();
  const versions = useApi<Version[]>(own ? `/v1/library/nodes/${id}/versions` : null);
  const [value, setValue] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const draft = versions.data?.find((v) => v.status === "draft" || v.status === "proposed");
  const start = () => { setValue(draft ? contentText(draft.content) : published); setMsg(null); setOpen(true); };
  useEffect(() => { if (open && !value) setValue(draft ? contentText(draft.content) : published); }, [open, draft]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = !own || !!versions.data;
  useEffect(() => { if (describe && ready) { start(); setTimeout(() => card.current?.scrollIntoView({ block: "center" }), 50); } }, [describe, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return msg ? <div className="row"><span className="notice" role="status">{msg}</span></div> : null;
  const save = async (publish: boolean) => {
    setError(null);
    try {
      const v = await api<{ version: number }>(`/v1/library/nodes/${id}/versions`,
        { method: "POST", body: { content: toContent(value), status: own ? "draft" : "proposed" } });
      if (publish) await api(`/v1/nodes/${id}/versions/${v.version}/publish`, { method: "POST" });
      setMsg(publish ? t("v{v} gepubliceerd.", { v: v.version }) : own ? t("Concept v{v} bewaard.", { v: v.version }) : t("Voorstel v{v} ingediend. De eigenaar keurt het goed.", { v: v.version }));
      setOpen(false); onSaved();
    } catch (e) { setError(e as Error); }
  };
  return (
    <div ref={card}><Card title={describe ? t("Beschrijf deze {name}", { name: describe }) : own ? (draft ? t("Verder met concept v{v}", { v: draft.version }) : t("Bewerken")) : t("Voorstel doen")}>
      <ErrorNote error={error} />
      <Editor value={value} onChange={setValue} />
      <div className="row">
        {own && <button className="btn btn-primary" disabled={!value.trim()} onClick={() => save(true)}>{t("Publiceren")}</button>}
        <button className={own ? "btn btn-secondary" : "btn btn-primary"} disabled={!value.trim()} onClick={() => save(false)}>
          {own ? t("Bewaren als concept") : t("Voorstel indienen")}</button>
        <button className="btn btn-quiet" onClick={() => setOpen(false)}>{t("Annuleren")}</button>
      </div>
    </Card></div>
  );
}

type Node = { id: string; title: string; parent_id: string | null; level_type_id: string };
type Owned = { id: string; title: string; parent_id: string | null; position: number };

// Eigenaar: hernoemen, verplaatsen (alleen naar een plek die bij de ladder past) en verwijderen.
function NodeSettings({ id, inline, onSaved }: { id: string; inline?: boolean; onSaved: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(!!inline);
  const node = useApi<Node>(open ? `/v1/library/nodes/${id}` : null);
  const owned = useApi<Owned[]>(open ? "/v1/library/owned-nodes" : null);
  const types = useApi<LevelType[]>(open ? LEVEL_TYPES : null);
  const meth = useMethodology().data;
  const [form, setForm] = useState<{ title: string; parent: string } | null>(null);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  if (!open) return <div><button className="btn btn-quiet" onClick={() => setOpen(true)}>{t("Instellingen")}</button></div>;
  const n = node.data;
  const f = form ?? (n ? { title: n.title, parent: n.parent_id ?? "" } : null);
  const pos = types.data?.find((lt) => lt.id === n?.level_type_id)?.position ?? 0;
  // Pad per knoop en alle onderliggende knopen van deze knoop (daar kan hij niet naartoe).
  const byId = new Map((owned.data ?? []).map((o) => [o.id, o]));
  const path = (o: Owned): string => { const up = o.parent_id && byId.get(o.parent_id); return up ? `${path(up)} / ${o.title}` : o.title; };
  const below = (o: Owned): boolean => o.id === id || (!!o.parent_id && !!byId.get(o.parent_id) && below(byId.get(o.parent_id)!));
  const targets = (owned.data ?? []).filter((o) => !below(o) && o.position === parentOf(meth, pos)).map((o) => ({ id: o.id, label: path(o) })).sort((a, b) => a.label.localeCompare(b.label));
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
    <Card title={t("Instellingen")}>
      <ErrorNote error={error ?? node.error} />
      {f && (
        <div className="stack">
          <Field label={t("Titel")}><input className="input" value={f.title} onChange={(e) => setForm({ ...f, title: e.target.value })} /></Field>
          <Field label={t("Laag")}><input className="input" value={levelLabel(types.data?.find((lt) => lt.position === pos)?.name ?? "")} disabled /></Field>
          <Field label={t("Valt onder")}><select className="input" value={f.parent} onChange={(e) => setForm({ ...f, parent: e.target.value })}>
            {(isOrgWide(meth, pos) || pos === topLevel(meth)) && <option value="">{t("Bovenaan")}</option>}
            {targets.map((lt) => <option key={lt.id} value={lt.id}>{lt.label}</option>)}</select></Field>
          <div className="row">
            <button className="btn btn-primary" disabled={!f.title.trim()} onClick={save}>{t("Opslaan")}</button>
            <button className="btn btn-quiet" onClick={() => { setForm(null); if (!inline) setOpen(false); }}>{t("Annuleren")}</button>
            <span className="spacer" />
            {sure ? <><span className="muted">{t("Ook alles hieronder wordt verwijderd.")}</span>
              <button className="btn btn-sm btn-primary" onClick={remove}>{t("Definitief verwijderen")}</button>
              <button className="btn btn-sm btn-quiet" onClick={() => setSure(false)}>{t("Nee")}</button></>
              : <button className="btn btn-sm btn-quiet" onClick={() => setSure(true)}>{t("Verwijderen")}</button>}
          </div>
        </div>
      )}
    </Card>
  );
}

function Versions({ id, onPublished }: { id: string; onPublished: () => void }) {
  const t = useT();
  const versions = useApi<Version[]>(`/v1/library/nodes/${id}/versions`);
  const [error, setError] = useState<Error | null>(null);
  const act = async (path: string) => {
    try { await api(path, { method: "POST" }); versions.reload(); onPublished(); } catch (e) { setError(e as Error); }
  };
  return (
    <Card title={t("Versies")} actions={<button className="btn btn-sm btn-quiet" onClick={() => act(`/v1/nodes/${id}/review`)}>{t("Review bevestigen")}</button>}>
      <ErrorNote error={error} />
      {!versions.data?.length && <p className="muted">{t("Nog geen versies.")}</p>}
      <table><tbody>{versions.data?.map((v) => (
        <tr key={v.version}>
          <td className="mono">v{v.version}</td><td><StatusTag status={v.status} /></td>
          <td className="muted">{v.created_by ?? t("onbekend")} · {fmtDateNum(v.created_at)}</td>
          <td className="muted">{v.status === "rejected" ? v.review_note : v.note}</td>
          <td style={{ textAlign: "right" }}>{v.status === "proposed"
            ? <a className="btn btn-sm btn-primary" href={`#/proposals/${id}/${v.version}`}>{t("Beoordelen")}</a>
            : v.status === "draft" &&
            <button className="btn btn-sm btn-primary" onClick={() => act(`/v1/nodes/${id}/versions/${v.version}/publish`)}>{t("Publiceren")}</button>}</td>
        </tr>))}</tbody></table>
    </Card>
  );
}

// Toevoegen volgt de ladder. Bovenaan: een stuk van de hele organisatie (strategie, missie, visie, bestuursbesluit) of een afdeling
// (afdeling). Daaronder altijd precies de volgende laag, zonder keuze: de API kiest die zelf.
function NewNode({ parent, position, level, types: given, onDone, open: openProp, setOpen: setOpenProp }: { parent: string | null; position: number; level?: number; types?: LevelType[] | null; onDone: () => void; open?: boolean; setOpen?: (v: boolean) => void }) {
  const t = useT();
  const fetched = useApi<LevelType[]>(given ? null : LEVEL_TYPES);
  const types = given ?? fetched.data;
  const depts = useApi<{ id: string; name: string }[]>(parent ? null : DEPTS_API);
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
  const [openOwn, setOpenOwn] = useState(false);
  const open = openProp ?? openOwn;
  const setOpen = setOpenProp ?? setOpenOwn;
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
      const n = await api<Item>(NODES_API, { method: "POST", body: { parent_id: parent, title,
        ...(parent ? {} : { level_type_id: types.find((lt) => lt.position === next)!.id,
          department_id: orgNext ? undefined : d }) } });
      setTitle(""); setAdded(n.title ?? title); onDone();
    } catch (e) { setError(e as Error); }
    finally { setBusy(false); }
  };
  if (!open && !added) return setOpenProp ? null : <div className="row"><button className="btn btn-secondary" onClick={() => setOpen(true)}>+ {label}</button></div>;
  return (
    <Card title={t("{name} toevoegen", { name: label })} actions={<button className="btn btn-sm btn-quiet" onClick={() => { setOpen(false); setAdded(null); }}>{t("Sluiten")}</button>}>
      <ErrorNote error={error} />
      <form className="row" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        {!parent && level === undefined && <Field label={t("Soort")}><select className="input" value={next} onChange={(e) => setTop(Number(e.target.value))}>
          {meth.levels.filter((l) => l.org_wide || l.position === topLevel(meth)).sort((a, b) => b.position - a.position).map((l) =>
            <option key={l.position} value={l.position}>{l.name} {l.org_wide ? t("(beleid & strategie)") : ""}</option>)}</select></Field>}
        {!parent && !orgNext && noDepts && <p className="muted">{t("Je bent nog geen eigenaar in een afdeling. Een beheerder geeft je de rol Eigenaar onder Gebruikers.")}</p>}
        {!parent && !orgNext && !noDepts && depts.data!.length > 1 && <Field label={t("Organisatieonderdeel")}><select className="input" value={dept} onChange={(e) => setDept(e.target.value)}>
          {depts.data!.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>}
        <Field label={t("Titel")}><input className="input" value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} /></Field>
        <button type="submit" className="btn btn-primary" disabled={!title.trim() || busy || (!parent && !orgNext && noDepts)}>{busy ? t("Bezig…") : t("Toevoegen")}</button>
      </form>
      {added && <p className="muted" role="status">{t("“{title}” is toegevoegd.", { title: added })}</p>}
    </Card>
  );
}

type Cand = { id: string; title: string; path: string };

// Alle geldige ouders op een laag (positie), met kruimelpad, waar de gebruiker eigenaar is. Loopt de boom af via de generieke lijst-API.
async function loadParents(want: number, meth: Methodology): Promise<Cand[]> {
  const out: Cand[] = [];
  let level: { id: string; path: string[] }[] = [{ id: "", path: [] }];
  for (let depth = 0; depth < 8 && level.length; depth++) {
    const lists = await Promise.all(level.map(async (n) => ({ n, kids: await api<Item[]>(n.id ? `/v1/nodes?parent=${n.id}` : "/v1/nodes") })));
    level = [];
    for (const { n, kids } of lists) for (const k of kids) {
      const path = [...n.path, k.title];
      if (k.position === want) out.push({ id: k.id, title: k.title, path: n.path.join(" › ") });
      else if (k.position !== undefined && k.position < want && !isOrgWide(meth, k.position)) level.push({ id: k.id, path });
    }
  }
  const mine = await Promise.all(out.slice(0, 80).map(async (c) => (await api<MyRight>(`${NODES_API}/${c.id}/me`).catch(() => null))?.own ? c : null));
  return mine.filter((c): c is Cand => !!c);
}

// Zoekbare keuzelijst (combobox) met kruimelpad per optie.
function ParentPicker({ options, value, onChange, label }: { options: Cand[]; value: string; onChange: (id: string) => void; label: string }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const sel = options.find((o) => o.id === value);
  const shown = options.filter((o) => `${o.path} ${o.title}`.toLowerCase().includes(q.toLowerCase())).slice(0, 50);
  return (
    <div className="menu">
      <input className="input" role="combobox" aria-expanded={open} aria-controls="parent-list" aria-label={label} autoComplete="off"
        placeholder={t("Zoek…")} value={open ? q : sel ? (sel.path ? `${sel.path} › ${sel.title}` : sel.title) : q}
        onFocus={() => { setOpen(true); setQ(""); }} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); if (e.key === "Enter" && open) { e.preventDefault(); if (shown[0]) { onChange(shown[0].id); setOpen(false); } } }} />
      {open && <div className="flow-menu-pop" id="parent-list" role="listbox" aria-label={label} style={{ maxHeight: 240, overflowY: "auto", position: "static", marginTop: 4 }}>
        {shown.length === 0 && <span className="muted">{t("Niets gevonden.")}</span>}
        {shown.map((o) => <button key={o.id} type="button" role="option" aria-selected={o.id === value} className="flow-mi"
          onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(o.id); setOpen(false); }}>
          <strong>{o.title}</strong>{o.path && <span className="muted"> · {o.path}</span>}</button>)}</div>}
    </div>);
}

// Eén plus-knop voor alles wat je toevoegt. Lagen en namen komen uit de methodiek van de tenant. Bovenste lagen: direct een titel;
// lagere lagen: eerst kiezen onder welk onderdeel het komt (zoekbare keuzelijst met pad).
function AddMenu({ meth, types, onDone }: { meth: Methodology; types: LevelType[] | null; onDone: () => void }) {
  const t = useT();
  const depts = useApi<{ id: string; name: string }[]>(DEPTS_API);
  const [pos, setPos] = useState<number | null>(null);
  const [title, setTitle] = useState("");
  const [parent, setParent] = useState("");
  const [dept, setDept] = useState("");
  const [cands, setCands] = useState<Cand[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const top = topLevel(meth);
  const levels = [...meth.levels].sort((a, b) => a.position - b.position);
  const isTop = (p: number) => p === top || isOrgWide(meth, p);
  const canAdd = (p: number) => !isTop(p) || isOrgWide(meth, p) || !!depts.data?.length;
  useEffect(() => {
    setCands(null); setParent("");
    if (pos === null || isTop(pos)) return;
    const up = parentOf(meth, pos);
    if (up === undefined) { setCands([]); return; }
    let live = true;
    loadParents(up, meth).then((c) => { if (live) { setCands(c); if (c.length === 1) setParent(c[0]!.id); } }).catch((e) => { if (live) { setError(e as Error); setCands([]); } });
    return () => { live = false; };
  }, [pos]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!types?.length) return null;
  const name = pos === null ? "" : levelName(meth, pos);
  const create = async () => {
    if (busy || pos === null || !title.trim()) return;
    setBusy(true); setError(null); setAdded(null);
    try {
      const top1 = isTop(pos);
      const n = await api<Item>(NODES_API, { method: "POST", body: { parent_id: top1 ? null : parent, title,
        ...(top1 ? { level_type_id: types.find((lt) => lt.position === pos)!.id, department_id: isOrgWide(meth, pos) ? undefined : dept || depts.data?.[0]?.id } : {}) } });
      setTitle(""); setAdded(n.title ?? title); onDone();
    } catch (e) { setError(e as Error); }
    finally { setBusy(false); }
  };
  const ready = pos !== null && !!title.trim() && (isTop(pos) ? isOrgWide(meth, pos) || !!depts.data?.length : !!parent);
  return (
    <>
      <details className="menu flow-menu" onClick={(e) => { if ((e.target as HTMLElement).closest("button")) e.currentTarget.removeAttribute("open"); }}>
        <summary className="btn btn-primary add-btn" aria-label={t("Toevoegen")}>+ {t("Toevoegen")}</summary>
        <div className="flow-menu-pop" role="menu">{levels.filter((l) => canAdd(l.position)).map((l) =>
          <button key={l.position} type="button" role="menuitem" className="flow-mi" onClick={() => { setPos(l.position); setAdded(null); setError(null); }}>{l.name}</button>)}</div>
      </details>
      {pos !== null && (
        <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) setPos(null); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-label={t("{name} toevoegen", { name })}>
            <h2>{t("{name} toevoegen", { name })}</h2>
            <ErrorNote error={error} />
            <form onSubmit={(e) => { e.preventDefault(); void create(); }}>
              {!isTop(pos) && <Field label={t("Onder welk {name}?", { name: levelName(meth, parentOf(meth, pos) ?? pos).toLowerCase() })}>
                {cands === null ? <span className="muted">{t("Laden…")}</span> : cands.length === 0
                  ? <span className="muted">{t("Je bent nog geen eigenaar van een {name}.", { name: levelName(meth, parentOf(meth, pos) ?? pos).toLowerCase() })}</span>
                  : <ParentPicker options={cands} value={parent} onChange={setParent} label={t("Bovenliggend onderdeel")} />}</Field>}
              {isTop(pos) && !isOrgWide(meth, pos) && (depts.data?.length ?? 0) > 1 && <Field label={t("Organisatieonderdeel")}><select className="input" value={dept} onChange={(e) => setDept(e.target.value)}>
                {depts.data!.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>}
              <Field label={t("Titel")}><input className="input" autoFocus value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} /></Field>
              {added && <p className="muted" role="status">{t("“{title}” is toegevoegd.", { title: added })}</p>}
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setPos(null)}>{added ? t("Sluiten") : t("Annuleren")}</button>
                <button type="submit" className="btn btn-primary" disabled={!ready || busy}>{busy ? t("Bezig…") : t("Toevoegen")}</button>
              </div>
            </form>
          </div>
        </div>)}
    </>
  );
}

// Externe bronnen: verwijzingen naar PIM, DAM, brandbank, HR- of legal-systeem. Inhoud blijft in dat systeem.
function Sources({ id, sources, own, onChange }: { id: string; sources: Source[]; own: boolean; onChange: () => void }) {
  const t = useT();
  const list = useApi<(Source & { id: string })[]>(own ? `/v1/library/nodes/${id}/sources` : null);
  const [f, setF] = useState({ system: "", label: "", ref: "" });
  const [error, setError] = useState<Error | null>(null);
  const items = own ? list.data ?? [] : sources;
  if (!own && !items.length) return null;
  const act = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); list.reload(); onChange(); } catch (e) { setError(e as Error); } };
  return (
    <Card title={t("Externe bronnen")}>
      <ErrorNote error={error ?? list.error} />
      {own && !items.length && <p className="muted">{t("Verwijs naar kennis die in een ander systeem staat (bijv. PIM, DAM of brandbank). Nordstyr slaat die inhoud niet op; de AI krijgt de verwijzing mee.")}</p>}
      <div className="list">{items.map((s, i) => (
        <div key={s.id ?? i} className="row"><a href={s.ref} target="_blank" rel="noreferrer">{s.label}</a>
          <span className="tag tag-plain">{s.system}</span><span className="spacer" />
          {own && s.id && <button className="btn btn-sm btn-quiet" onClick={() => act(() => api(`/v1/library/nodes/${id}/sources/${s.id}`, { method: "DELETE" }))}>{t("Verwijderen")}</button>}</div>))}</div>
      {own && <div className="row">
        <input className="input" aria-label={t("Systeem")} placeholder={t("Systeem (bijv. Akeneo)")} value={f.system} onChange={(e) => setF({ ...f, system: e.target.value })} />
        <input className="input" aria-label={t("Omschrijving")} placeholder={t("Omschrijving")} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />
        <input className="input" aria-label={t("Link")} placeholder="https://..." value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} />
        <button className="btn btn-secondary" disabled={!f.system.trim() || !f.label.trim() || !f.ref.trim()} onClick={() => act(async () => {
          await api(`/v1/library/nodes/${id}/sources`, { method: "POST", body: { adapter: "link", ...f } }); setF({ system: "", label: "", ref: "" });
        })}>{t("Toevoegen")}</button></div>}
    </Card>
  );
}
