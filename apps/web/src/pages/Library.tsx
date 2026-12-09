// Bibliotheek: bladeren, lezen, voorstel doen, versies publiceren, sub-pagina's toevoegen, review bevestigen.
import { useState } from "react";
import { api, type Item, type MyRight, type Page, type Version } from "../api";
import { Card, ErrorNote, Field, StatusTag } from "../components/ui";
import { go } from "../router";
import { useApi } from "../useApi";

const text = (c: Record<string, unknown> | null | undefined) =>
  c == null ? "" : typeof c.text === "string" ? c.text : JSON.stringify(c, null, 2);

export function Library({ id }: { id?: string }) {
  const children = useApi<Item[]>(id ? `/v1/nodes?parent=${id}` : "/v1/nodes");
  const due = useApi<(Item & { due_at: string })[]>(id ? null : "/v1/library/review-due");
  return (
    <>
      {id ? <PageView id={id} onChange={children.reload} /> : <div className="head"><h1>Bibliotheek</h1></div>}
      {!id && !!due.data?.length && (
        <Card title="Review nodig">
          <div className="list">{due.data.map((d) => (
            <a key={d.id} href={`#/library/${d.id}`}><span>{d.title}</span><span className="tag tag-revise">verlopen</span></a>))}</div>
        </Card>
      )}
      <Card title={id ? "Onderliggend" : "Kasten"}>
        <ErrorNote error={children.error} />
        {children.data?.length === 0 && <p className="muted">Nog niets zichtbaar.</p>}
        <div className="list">{children.data?.map((n) => <a key={n.id} href={`#/library/${n.id}`}>{n.title}<span className="muted">›</span></a>)}</div>
      </Card>
      {!id && <NewNode parent={null} onDone={children.reload} />}
    </>
  );
}

function PageView({ id, onChange }: { id: string; onChange: () => void }) {
  const page = useApi<Page>(`/v1/nodes/${id}`);
  const me = useApi<MyRight>(`/v1/library/nodes/${id}/me`);
  const p = page.data;
  return (
    <>
      <ErrorNote error={page.error} />
      {p && (
        <>
          <div className="crumbs"><a href="#/library">Bibliotheek</a>{p.path?.slice(0, -1).map((t, i) => <span key={i}>/ {t}</span>)}</div>
          <div className="head">
            <h1>{p.title}</h1>
            <div className="row">
              {p.version ? <span className="tag tag-ok">v{p.version} goedgekeurd</span> : <span className="tag tag-line">nog niet goedgekeurd</span>}
              {p.owner && <span className="tag tag-plain">eigenaar: {p.owner}</span>}
            </div>
          </div>
          {p.version ? <div className="card read">{text(p.content)}</div> : <p className="muted">Er is nog geen goedgekeurde versie.</p>}
        </>
      )}
      {me.data?.contribute && <Propose id={id} current={text(p?.content)} />}
      {me.data?.own && <Versions id={id} onPublished={page.reload} />}
      {me.data?.own && <NewNode parent={id} onDone={onChange} />}
    </>
  );
}

function Propose({ id, current }: { id: string; current: string }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(current);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  if (!open) return <div><button className="btn btn-secondary" onClick={() => { setValue(current); setOpen(true); }}>Wijziging voorstellen</button></div>;
  const send = async () => {
    try {
      const v = await api<{ version: number }>(`/v1/library/nodes/${id}/versions`, { method: "POST", body: { content: { text: value }, status: "proposed" } });
      setMsg(`Voorstel v${v.version} ingediend. De eigenaar keurt het goed.`); setOpen(false);
    } catch (e) { setError(e as Error); }
  };
  return (
    <Card title="Wijziging voorstellen">
      <ErrorNote error={error} />
      <textarea className="input" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Inhoud" />
      <div className="row"><button className="btn btn-primary" onClick={send}>Voorstel indienen</button>
        <button className="btn btn-quiet" onClick={() => setOpen(false)}>Annuleren</button></div>
      {msg && <div className="notice">{msg}</div>}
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
    <Card title="Versies" actions={<button className="btn btn-sm btn-quiet" onClick={() => act(`/v1/library/nodes/${id}/review`)}>Review bevestigen</button>}>
      <ErrorNote error={error} />
      {!versions.data?.length && <p className="muted">Nog geen versies.</p>}
      <table><tbody>{versions.data?.map((v) => (
        <tr key={v.version}>
          <td className="mono">v{v.version}</td><td><StatusTag status={v.status} /></td>
          <td className="muted">{v.created_by ?? "onbekend"} · {new Date(v.created_at).toLocaleDateString("nl-NL")}</td>
          <td style={{ textAlign: "right" }}>{(v.status === "draft" || v.status === "proposed") &&
            <button className="btn btn-sm btn-primary" onClick={() => act(`/v1/library/nodes/${id}/versions/${v.version}/publish`)}>Publiceren</button>}</td>
        </tr>))}</tbody></table>
    </Card>
  );
}

function NewNode({ parent, onDone }: { parent: string | null; onDone: () => void }) {
  const types = useApi<{ id: string; name: string; position: number }[]>("/v1/library/level-types");
  // Een kast hoort bij een afdeling waarin je eigenaar (node.own) bent; daaronder erft het van de bovenliggende laag.
  const depts = useApi<{ id: string; name: string }[]>(parent ? null : "/v1/library/owned-departments");
  const [title, setTitle] = useState("");
  const [type, setType] = useState("");
  const [dept, setDept] = useState("");
  const [error, setError] = useState<Error | null>(null);
  if (!types.data) return null;
  if (!types.data.length) return parent ? null : (
    <Card title="Kast toevoegen"><p className="muted">De bibliotheek heeft nog geen indeling. Een beheerder legt die vast onder Organisatie, bij Indeling bibliotheek.</p></Card>);
  if (!parent && depts.data && !depts.data.length) return (
    <Card title="Kast toevoegen"><p className="muted">Je bent nog geen eigenaar in een afdeling. Een beheerder geeft je de rol Eigenaar onder Gebruikers.</p></Card>);
  if (!parent && !depts.data) return null;
  const create = async () => {
    try {
      const n = await api<Item>("/v1/library/nodes", { method: "POST", body: { parent_id: parent, level_type_id: type || types.data![0].id, title,
        ...(parent ? {} : { department_id: dept || depts.data![0].id }) } });
      setTitle(""); onDone(); go(`library/${n.id}`);
    } catch (e) { setError(e as Error); }
  };
  return (
    <Card title={parent ? "Onderdeel toevoegen" : "Kast toevoegen"}>
      <ErrorNote error={error} />
      <div className="row">
        <select className="input" value={type} onChange={(e) => setType(e.target.value)} aria-label="Soort">
          {types.data.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        {!parent && <select className="input" value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Afdeling">
          {depts.data!.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
        <Field label="Titel"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <button className="btn btn-primary" disabled={!title.trim()} onClick={create}>Toevoegen</button>
      </div>
    </Card>
  );
}
