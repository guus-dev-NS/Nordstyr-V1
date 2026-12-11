// Rollen en rechten als matrix: rechten (rijen) x rollen (kolommen), direct opgeslagen.
import { useState } from "react";
import { api } from "../api";
import { Card, ErrorNote } from "../components/ui";
import { useApi } from "../useApi";

type Perm = { code: string; category: string; description: string };
type Grant = { code: string; scope: Scope };
type Role = { id: string; name: string; description: string | null; is_system: boolean; permissions: Grant[] };
type Scope = "own_department" | "department_tree" | "organization";
const scopes: Record<Scope, string> = { own_department: "Eigen afdeling", department_tree: "Afdeling + onderliggend", organization: "Hele organisatie" };
const scopeShort: Record<Scope, string> = { own_department: "Eigen", department_tree: "Onder", organization: "Alles" };
const categoryLabel = (c: string) => c.charAt(0).toUpperCase() + c.slice(1).replace(/[_.]/g, " ");

export function Roles() {
  const roles = useApi<Role[]>("/v1/admin/roles");
  const perms = useApi<Perm[]>("/v1/admin/permissions");
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const fail = (e: unknown) => setError(e as Error);
  const create = async () => {
    try { await api("/v1/admin/roles", { method: "POST", body: { name } }); setName(""); setAdding(false); roles.reload(); } catch (e) { fail(e); }
  };
  const save = async (role: Role, grants: Grant[]) => {
    try {
      await api(`/v1/admin/roles/${role.id}/permissions`, { method: "PUT", body: grants });
      setError(null); roles.reload();
    } catch (e) { fail(e); }
  };
  const remove = async (role: Role) => {
    try { await api(`/v1/admin/roles/${role.id}`, { method: "DELETE" }); roles.reload(); } catch (e) { fail(e); }
  };
  const toggle = (role: Role, code: string, on: boolean, scope: Scope = "department_tree") => {
    const rest = role.permissions.filter((g) => g.code !== code);
    return save(role, on ? [...rest, { code, scope }] : rest);
  };
  const groups = [...new Set((perms.data ?? []).map((p) => p.category))];
  return (
    <Card title={`Rollen${roles.data ? ` (${roles.data.length})` : ""}`} actions={
      <button className="btn btn-sm" aria-label="Nieuwe rol" onClick={() => setAdding(!adding)}>{adding ? "Annuleren" : "+ Rol"}</button>}>
      <ErrorNote error={roles.error ?? perms.error ?? error} />
      {adding && <div className="row"><input className="input" placeholder="Naam, bijv. Teamlead Sales" value={name} onChange={(e) => setName(e.target.value)} aria-label="Naam" />
        <button className="btn btn-primary" disabled={!name.trim()} onClick={create}>Rol maken</button></div>}
      <p className="muted">Zet per rol aan wat die mag. Wijzigingen worden direct opgeslagen. Eigen = eigen afdeling, Onder = afdeling en onderliggende, Alles = hele organisatie.</p>
      <div className="matrix-wrap"><table className="matrix">
        <thead><tr><th>Recht</th>{roles.data?.map((r) => (
          <th key={r.id} className="matrix-col">{r.name}
            {!r.is_system && <button className="btn btn-sm btn-quiet" aria-label={`Verwijder ${r.name}`} title="Rol verwijderen" onClick={() => remove(r)}>×</button>}</th>))}</tr></thead>
        <tbody>{groups.map((g) => [
          <tr key={`g-${g}`} className="matrix-group"><th colSpan={(roles.data?.length ?? 0) + 1}>{categoryLabel(g)}</th></tr>,
          ...(perms.data ?? []).filter((p) => p.category === g).map((p) => (
            <tr key={p.code} title={p.code}><td>{p.description}</td>
              {roles.data?.map((r) => {
                const grant = r.permissions.find((x) => x.code === p.code);
                return (<td key={r.id} className="matrix-cell">
                  <input type="checkbox" aria-label={`${p.description} voor ${r.name}`} checked={!!grant} onChange={(e) => toggle(r, p.code, e.target.checked)} />
                  {grant && <select className="matrix-scope" value={grant.scope} aria-label={`bereik ${p.description} voor ${r.name}`} title={scopes[grant.scope]}
                    onChange={(e) => toggle(r, p.code, true, e.target.value as Scope)}>
                    {Object.entries(scopeShort).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
                </td>);
              })}</tr>))])}</tbody>
      </table></div>
    </Card>
  );
}
