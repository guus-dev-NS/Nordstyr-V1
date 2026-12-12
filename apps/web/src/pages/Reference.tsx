// Instellingen > Richtlijnen & bronnen (module ref_data): bedrijfsbrede kennis (HR, legal, compliance, merk) die als guardrails
// voor elk proces geldt. Beheerder maakt richtlijnengroepen en wijst een eigenaar aan; eigenaar beheert onderwerpen,
// publiceert en legt bronnen vast; iedereen leest gepubliceerde inhoud en kan een voorstel doen. Rechten: de API.
import { useState } from "react";
import { api, download } from "../api";
import { Card, ErrorNote, Field, PageHead, StatusPill, StatusTag, Tabs } from "../components/ui";
import { contentText, Editor, Markdown, toContent } from "../components/editor";
import { N, useT } from "../i18n";
import { useApi } from "../useApi";

type Category = "hr" | "legal" | "compliance" | "brand" | "other";
const CATEGORY: Record<Category, string> = { hr: N("HR"), legal: N("Legal"), compliance: N("Compliance"), brand: N("Merk en huisstijl"), other: N("Overig") };
type Cabinet = { id: string; name: string; category: Category; description: string | null; owner_user_id: string; owner: string | null; owns: boolean; items: number };
type ItemRow = { id: string; title: string; owner: string | null; owns: boolean; published_version: number | null; proposals: number };
type Version = { version: number; status: "draft" | "proposed" | "published" | "superseded" | "rejected"; content: Record<string, unknown>;
  note: string | null; review_note: string | null; created_at: string; created_by: string | null };
type Source = { id: string; system: string; label: string; ref: string };
type Doc = { id: string; file_name: string; size_bytes: number; created_at: string; created_by: string | null };
type Detail = { id: string; title: string; cabinet_id: string; cabinet: string; owner: string | null; owns: boolean; versions: Version[];
  sources: Source[]; documents?: Doc[] };
const DOC_ACCEPT = ".pdf,.doc,.docx,.rtf,.odt,.xls,.xlsx,.ods,.csv,.ppt,.pptx,.odp,.md,.txt,.png,.jpg,.jpeg";
const kb = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
type User = { id: string; email: string; display_name: string | null; status: string };

export function Reference({ cabinet, item }: { cabinet?: string; item?: string }) {
  if (cabinet === "item" && item) return <ItemView id={item} />;
  if (cabinet) return <CabinetView id={cabinet} />;
  return <Cabinets />;
}

function Cabinets() {
  const t = useT();
  const s = useApi<{ can_manage: boolean; cabinets: Cabinet[] }>("/v1/reference/cabinets");
  const [adding, setAdding] = useState(false);
  return (
    <div className="stack">
      <PageHead title={t("Richtlijnen & bronnen")} count={s.data?.cabinets.length}
        text={t("Kennis die voor de hele organisatie geldt, zoals HR-beleid, juridische kaders, compliance en huisstijl. Iedereen leest de goedgekeurde inhoud; AI-toepassingen krijgen dit als guardrails vóór afdelingskennis.")}
        actions={s.data?.can_manage && !adding &&
          <button className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>{t("Richtlijnengroep toevoegen")}</button>} />
      <ErrorNote error={s.error} />
      {adding && <Card title={t("Nieuwe richtlijnengroep")}><CabinetForm onDone={() => { setAdding(false); s.reload(); }} /></Card>}
      {s.data && (s.data.cabinets.length === 0
        ? <p className="muted">{t("Nog geen richtlijnengroepen.")}</p>
        : <div className="cabinet-grid">{s.data.cabinets.map((c) =>
            <a key={c.id} className="card cabinet-card" href={`#/admin/reference/${c.id}`}>
              <span className="cabinet-top"><span className="tag tag-plain">{t(CATEGORY[c.category])}</span>{cabinetStatus(c, t)}</span>
              <strong>{c.name}</strong>
              {c.description && <span className="muted">{c.description}</span>}
              <span className="cabinet-meta muted"><span>{t(c.items === 1 ? "{n} onderwerp" : "{n} onderwerpen", { n: c.items })}</span><span>{c.owner ?? t("geen eigenaar")}</span></span>
            </a>)}</div>)}
    </div>
  );
}

const cabinetStatus = (c: Cabinet, t: ReturnType<typeof useT>) => !c.owner ? <StatusPill tone="warn">{t("Geen eigenaar")}</StatusPill>
  : c.items === 0 ? <StatusPill>{t("Leeg")}</StatusPill> : <StatusPill tone="ok">{t("Actief")}</StatusPill>;

function CabinetForm({ initial, onDone }: { initial?: Cabinet; onDone: () => void }) {
  const t = useT();
  const users = useApi<User[]>("/v1/admin/users");
  const [name, setName] = useState(initial?.name ?? "");
  const [category, setCategory] = useState<Category>(initial?.category ?? "hr");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [owner, setOwner] = useState(initial?.owner_user_id ?? "");
  const [error, setError] = useState<Error | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    const body = { name, category, description: description || null, owner_user_id: owner };
    try {
      await api(initial ? `/v1/reference/cabinets/${initial.id}` : "/v1/reference/cabinets", { method: initial ? "PATCH" : "POST", body });
      onDone();
    } catch (err) { setError(err as Error); }
  }
  return (
    <form className="stack" onSubmit={save}>
      <ErrorNote error={error ?? users.error} />
      <Field label={t("Naam")}><input className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={200} /></Field>
      <Field label={t("Soort")}>
        <select className="input" value={category} onChange={(e) => setCategory(e.target.value as Category)}>
          {Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}
        </select>
      </Field>
      <Field label={t("Omschrijving")}><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} /></Field>
      <Field label={t("Eigenaar")}>
        <select className="input" value={owner} onChange={(e) => setOwner(e.target.value)} required>
          <option value="">{t("Kies een eigenaar")}</option>
          {users.data?.filter((u) => u.status === "active").map((u) => <option key={u.id} value={u.id}>{u.display_name ?? u.email}</option>)}
        </select>
      </Field>
      <div className="row"><button className="btn btn-primary">{t("Opslaan")}</button>
        <button type="button" className="btn btn-secondary" onClick={onDone}>{t("Annuleren")}</button></div>
    </form>
  );
}

function CabinetView({ id }: { id: string }) {
  const t = useT();
  const s = useApi<{ cabinet: Cabinet & { can_edit: boolean }; items: ItemRow[] }>(`/v1/reference/cabinets/${id}/items`);
  const list = useApi<{ can_manage: boolean; cabinets: Cabinet[] }>("/v1/reference/cabinets");
  const [title, setTitle] = useState("");
  const [editing, setEditing] = useState(false);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const cab = s.data?.cabinet;
  const full = list.data?.cabinets.find((c) => c.id === id);
  async function add(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    try { await api(`/v1/reference/cabinets/${id}/items`, { method: "POST", body: { title } }); setTitle(""); s.reload(); }
    catch (err) { setError(err as Error); }
  }
  async function remove() {
    try { await api(`/v1/reference/cabinets/${id}`, { method: "DELETE" }); location.hash = "#/admin/reference"; }
    catch (err) { setError(err as Error); }
  }
  return (
    <div className="stack">
      <div className="crumbs"><a href="#/admin/reference">{t("Richtlijnen & bronnen")}</a><span className="cur">{cab?.name ?? "…"}</span></div>
      <ErrorNote error={s.error ?? error} />
      {cab && <Card title={cab.name} actions={list.data?.can_manage && !editing && <div className="row">
          <button className="btn btn-sm btn-secondary" onClick={() => setEditing(true)}>{t("Wijzigen")}</button>
          {sure ? <><span className="muted">{t("Alle onderwerpen gaan mee.")}</span>
            <button className="btn btn-sm btn-primary" onClick={remove}>{t("Definitief verwijderen")}</button>
            <button className="btn btn-sm btn-quiet" onClick={() => setSure(false)}>{t("Nee")}</button></>
            : <button className="btn btn-sm btn-quiet" onClick={() => setSure(true)}>{t("Verwijderen")}</button>}</div>}>
        {editing && full ? <CabinetForm initial={full} onDone={() => { setEditing(false); s.reload(); list.reload(); }} />
          : <p className="muted">{t(CATEGORY[cab.category])}{cab.description ? ` · ${cab.description}` : ""}{full?.owner ? ` · ${t("eigenaar {name}", { name: full.owner })}` : ""}</p>}
        {s.data!.items.length === 0 ? <p className="muted">{t("Nog geen onderwerpen.")}</p>
          : <div className="list">{s.data!.items.map((i) =>
              <a key={i.id} href={`#/admin/reference/item/${i.id}`}>
                <span>{i.title}</span>
                <span className="row">{i.proposals > 0 && i.owns && <span className="tag tag-revise">{t("{n} voorstel", { n: i.proposals })}</span>}
                  {i.published_version ? <span className="muted">v{i.published_version}</span> : <span className="tag tag-line">{t("Nog niet goedgekeurd")}</span>}
                  <span className="muted">›</span></span>
              </a>)}</div>}
        {cab.can_edit && <form className="row" onSubmit={add}>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("Nieuw onderwerp, bijv. Verlofregeling")} required maxLength={200} />
          <button className="btn btn-primary">{t("Toevoegen")}</button></form>}
      </Card>}
    </div>
  );
}

function ItemView({ id }: { id: string }) {
  const t = useT();
  const s = useApi<Detail>(`/v1/reference/items/${id}`);
  const [text, setText] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [rejecting, setRejecting] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [src, setSrc] = useState({ system: "", label: "", ref: "" });
  const [error, setError] = useState<Error | null>(null);
  const [tab, setTab] = useState<"inhoud" | "documenten" | "bronnen">("inhoud");
  const d = s.data;
  const published = d?.versions.find((v) => v.status === "published");
  const open = d?.versions.filter((v) => v.status === "draft" || v.status === "proposed") ?? [];
  const act = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); s.reload(); } catch (err) { setError(err as Error); } };

  const save = (status: "draft" | "proposed") => act(async () => {
    await api(`/v1/reference/items/${id}/versions`, { method: "POST", body: { content: toContent(text ?? ""), status, note: note || null } });
    setText(null); setNote("");
  });
  return (
    <div className="stack">
      <div className="crumbs"><a href="#/admin/reference">{t("Richtlijnen & bronnen")}</a>
        {d && <a href={`#/admin/reference/${d.cabinet_id}`}>{d.cabinet}</a>}<span className="cur">{d?.title ?? "…"}</span></div>
      <ErrorNote error={s.error ?? error} />
      {d && <>
        <Tabs label="Onderwerp" active={tab} onSelect={(k) => setTab(k as typeof tab)} tabs={[
          { key: "inhoud", label: t("Inhoud") }, { key: "documenten", label: t("Documenten"), count: d.documents?.length ?? 0 },
          { key: "bronnen", label: t("Bronnen"), count: d.sources.length }]} />
        {tab === "inhoud" && <>
        <Card title={d.title} actions={text === null &&
          <button className="btn btn-sm btn-secondary" onClick={() => setText(published ? contentText(published.content) : "")}>
            {d.owns ? t("Bewerken") : t("Wijziging voorstellen")}</button>}>
          <p className="muted">{t("Eigenaar {name}", { name: d.owner ?? t("onbekend") })}{published ? ` · ${t("goedgekeurde versie {v}", { v: published.version })}` : ""}</p>
          {text !== null ? <div className="stack">
              <Editor value={text} onChange={setText} />
              {!d.owns && <Field label={t("Toelichting voor de eigenaar")}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} /></Field>}
              <div className="row">
                {d.owns ? <button className="btn btn-primary" onClick={() => save("draft")}>{t("Opslaan als concept")}</button>
                  : <button className="btn btn-primary" onClick={() => save("proposed")}>{t("Voorstel indienen")}</button>}
                <button className="btn btn-secondary" onClick={() => setText(null)}>{t("Annuleren")}</button></div>
            </div>
            : published ? <Markdown text={contentText(published.content)} /> : <p className="muted">{t("Er is nog geen goedgekeurde versie.")}</p>}
        </Card>

        {open.length > 0 && <Card title={d.owns ? t("Te beoordelen") : t("Jouw concepten en voorstellen")}>
          <div className="stack">{open.map((v) =>
            <div key={v.version} className="stack">
              <div className="row"><span>{t("Versie {v}", { v: v.version })} <StatusTag status={v.status} /></span>
                <span className="muted">{v.created_by ?? ""}{v.note ? ` · ${v.note}` : ""}</span></div>
              <Markdown text={contentText(v.content)} />
              {d.owns && <div className="row">
                <button className="btn btn-sm btn-primary" onClick={() => act(() => api(`/v1/reference/items/${id}/versions/${v.version}/publish`, { method: "POST" }))}>{t("Goedkeuren en publiceren")}</button>
                {v.status === "proposed" && (rejecting === v.version ? <>
                  <input className="input" placeholder={t("Reden van afwijzen")} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} />
                  <button className="btn btn-sm btn-secondary" disabled={!reason.trim()} onClick={() => act(async () => {
                    await api(`/v1/reference/items/${id}/versions/${v.version}/reject`, { method: "POST", body: { reason } });
                    setRejecting(null); setReason(""); })}>{t("Afwijzen")}</button></>
                  : <button className="btn btn-sm btn-secondary" onClick={() => setRejecting(v.version)}>{t("Afwijzen…")}</button>)}
              </div>}
            </div>)}</div>
        </Card>}
        </>}

        {tab === "documenten" && <Documents id={id} docs={d.documents ?? []} owns={d.owns} act={act} />}

        {tab === "bronnen" && <Card title={t("Bronnen in andere systemen")}>
          <p className="muted">{t("Verwijzing naar de plek waar dit beheerd wordt (bijv. PIM, DAM, HR-systeem). Live ophalen uit die systemen volgt later.")}</p>
          {d.sources.length === 0 ? <p className="muted">{t("Geen bronnen.")}</p>
            : <div className="list">{d.sources.map((x) => <div key={x.id} className="row">
                <a href={x.ref} target="_blank" rel="noreferrer">{x.label}</a><span className="tag tag-plain">{x.system}</span><span className="spacer" />
                {d.owns && <button className="btn btn-sm btn-quiet" onClick={() => act(() => api(`/v1/reference/items/${id}/sources/${x.id}`, { method: "DELETE" }))}>{t("Verwijderen")}</button>}
              </div>)}</div>}
          {d.owns && <form className="row" onSubmit={(e) => { e.preventDefault(); act(async () => {
              await api(`/v1/reference/items/${id}/sources`, { method: "POST", body: src }); setSrc({ system: "", label: "", ref: "" }); }); }}>
            <input className="input" placeholder={t("Systeem, bijv. Bynder")} value={src.system} onChange={(e) => setSrc({ ...src, system: e.target.value })} required maxLength={100} />
            <input className="input" placeholder={t("Omschrijving")} value={src.label} onChange={(e) => setSrc({ ...src, label: e.target.value })} required maxLength={200} />
            <input className="input" placeholder="https://…" value={src.ref} onChange={(e) => setSrc({ ...src, ref: e.target.value })} required type="url" />
            <button className="btn btn-secondary">{t("Toevoegen")}</button>
          </form>}
        </Card>}
      </>}
    </div>
  );
}

// Documenten die NordStyr zelf bewaart (beleid, handboek, tabellen). Iedereen downloadt; eigenaar uploadt en verwijdert.
function Documents({ id, docs, owns, act }: { id: string; docs: Doc[]; owns: boolean; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const t = useT();
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const upload = (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    void act(async () => {
      for (const f of Array.from(files)) {
        const form = new FormData();
        form.append("file", f);
        await api(`/v1/reference/items/${id}/documents`, { method: "POST", body: form });
      }
    }).finally(() => setBusy(false));
  };
  return (
    <Card title={t("Documenten")}>
      <p className="muted">{t("Bestanden die hier zelf bewaard worden, zoals een handboek, beleid of tabel. Iedereen in de organisatie kan ze downloaden.")}</p>
      {docs.length === 0 ? <p className="muted">{t("Nog geen documenten.")}</p>
        : <div className="list">{docs.map((x) => <div key={x.id} className="row">
            <button className="btn btn-sm btn-quiet" onClick={() => act(() => download(`/v1/reference/items/${id}/documents/${x.id}`, x.file_name))}>{x.file_name}</button>
            <span className="muted">{kb(x.size_bytes)}{x.created_by ? ` · ${x.created_by}` : ""}</span><span className="spacer" />
            {owns && <button className="btn btn-sm btn-quiet" onClick={() => act(() => api(`/v1/reference/items/${id}/documents/${x.id}`, { method: "DELETE" }))}>{t("Verwijderen")}</button>}
          </div>)}</div>}
      {owns && <label className="dropzone" data-over={over || undefined}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files); }}>
        <input className="visually-hidden" type="file" multiple accept={DOC_ACCEPT} disabled={busy}
          onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
        <strong>{busy ? t("Bezig met uploaden…") : t("Sleep bestanden hierheen of klik om te kiezen")}</strong>
        <span className="muted">{t("PDF, Word, Excel, PowerPoint, Markdown, tekst of afbeelding · max. 25 MB per bestand")}</span>
      </label>}
    </Card>
  );
}
