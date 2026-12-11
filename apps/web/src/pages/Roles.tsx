// Rollen en rechten: eigen rollen maken en per recht een bereik kiezen.
import { useState } from "react";
import { api } from "../api";
import { Card, ErrorNote } from "../components/ui";
import { useApi } from "../useApi";

type Perm = { code: string; category: string; description: string };
type Grant = { code: string; scope: Scope };
type Role = { id: string; name: string; description: string | null; is_system: boolean; permissions: Grant[] };
type Scope = "own_department" | "department_tree" | "organization";
const scopes: Record<Scope, string> = { own_department: "Eigen afdeling", department_tree: "Afdeling + onderliggend", organization: "Hele organisatie" };

export function Roles() {
  const roles = useApi<Role[]>("/v1/admin/roles");
  const perms = useApi<Perm[]>("/v1/admin/permissions");
  const [name, setName] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const create = async () => {
    try { await api("/v1/admin/roles", { method: "POST", body: { name } }); setName(""); roles.reload(); } catch (e) { setError(e as Error); }
  };
  const [adding, setAdding] = useState(false);
  return (
    <>
      <ErrorNote error={roles.error ?? error} />
      <Card title={`Rollen${roles.data ? ` (${roles.data.length})` : ""}`} actions={
        <button className="btn btn-sm" aria-label="Nieuwe rol" onClick={() => setAdding(!adding)}>{adding ? "Annuleren" : "+ Rol"}</button>}>
        {adding && <div className="row"><input className="input" placeholder="Naam, bijv. Teamlead Sales" value={name} onChange={(e) => setName(e.target.value)} aria-label="Naam" />
          <button className="btn btn-primary" disabled={!name.trim()} onClick={async () => { await create(); setAdding(false); }}>Rol maken</button></div>}
        <p className="muted">Klap een rol open om de rechten te zien of te wijzigen.</p>
      </Card>
      {roles.data?.map((r) => <RoleCard key={r.id} role={r} perms={perms.data ?? []} onChange={roles.reload} />)}
    </>
  );
}

function RoleCard({ role, perms, onChange }: { role: Role; perms: Perm[]; onChange: () => void }) {
  const [grants, setGrants] = useState<Record<string, Scope>>(Object.fromEntries(role.permissions.map((g) => [g.code, g.scope])));
  const [error, setError] = useState<Error | null>(null);
  const dirty = JSON.stringify(grants) !== JSON.stringify(Object.fromEntries(role.permissions.map((g) => [g.code, g.scope])));
  const save = async () => {
    try {
      await api(`/v1/admin/roles/${role.id}/permissions`, { method: "PUT", body: Object.entries(grants).map(([code, scope]) => ({ code, scope })) });
      onChange();
    } catch (e) { setError(e as Error); }
  };
  const remove = async () => { try { await api(`/v1/admin/roles/${role.id}`, { method: "DELETE" }); onChange(); } catch (e) { setError(e as Error); } };
  return (
    <details className="stack">
    <summary className="head"><h2>{role.name} <span className="muted">· {role.permissions.length} rechten</span></h2></summary>
    <Card actions={<div className="row">
      {role.is_system && <span className="tag tag-line">startrol</span>}
      <button className="btn btn-sm btn-primary" disabled={!dirty} onClick={save}>Opslaan</button>
      {!role.is_system && <button className="btn btn-sm btn-quiet" onClick={remove}>Verwijderen</button>}</div>}>
      <ErrorNote error={error} />
      <table><tbody>{perms.map((p) => (
        <tr key={p.code}>
          <td style={{ width: 32 }}><input type="checkbox" aria-label={p.code} checked={p.code in grants} onChange={(e) => setGrants((g) => {
            const n = { ...g }; if (e.target.checked) n[p.code] = "department_tree"; else delete n[p.code]; return n; })} /></td>
          <td>{p.description}<div className="mono muted">{p.code}</div></td>
          <td>{p.code in grants && (
            <select className="input" value={grants[p.code]} aria-label={`bereik ${p.code}`}
              onChange={(e) => setGrants((g) => ({ ...g, [p.code]: e.target.value as Scope }))}>
              {Object.entries(scopes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>)}</td>
        </tr>))}</tbody></table>
    </Card>
    </details>
  );
}
