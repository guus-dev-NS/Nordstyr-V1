// Rollen en rechten als matrix: rechten (rijen) x rollen (kolommen), direct opgeslagen.
import { useState } from "react";
import { api } from "../api";
import { Card, ErrorNote } from "../components/ui";
import { N, useT } from "../i18n";
import { useApi } from "../useApi";

type Perm = { code: string; category: string; description: string };
type Grant = { code: string; scope: Scope };
type Role = { id: string; name: string; description: string | null; is_system: boolean; permissions: Grant[] };
type Scope = "own_department" | "department_tree" | "organization";
const scopes: Record<Scope, string> = { own_department: N("Eigen afdeling"), department_tree: N("Afdeling + onderliggend"), organization: N("Hele organisatie") };
const scopeShort: Record<Scope, string> = { own_department: N("Eigen"), department_tree: N("Onder"), organization: N("Alles") };
const categoryLabel = (c: string) => c.charAt(0).toUpperCase() + c.slice(1).replace(/[_.]/g, " ");

export function Roles({ adding = false, onDone }: { adding?: boolean; onDone?: () => void }) {
  const t = useT();
  const roles = useApi<Role[]>("/v1/admin/roles");
  const perms = useApi<Perm[]>("/v1/admin/permissions");
  const [name, setName] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const fail = (e: unknown) => setError(e as Error);
  const create = async () => {
    try { await api("/v1/admin/roles", { method: "POST", body: { name } }); setName(""); onDone?.(); roles.reload(); } catch (e) { fail(e); }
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
    <Card title={`${t("Rollen")}${roles.data ? ` (${roles.data.length})` : ""}`}>
      <ErrorNote error={roles.error ?? perms.error ?? error} />
      {adding && <div className="row"><input className="input" placeholder={t("Naam, bijv. Teamlead Sales")} value={name} onChange={(e) => setName(e.target.value)} aria-label={t("Naam")} />
        <button className="btn btn-primary" disabled={!name.trim()} onClick={create}>{t("Rol maken")}</button></div>}
      <p className="muted">{t("Zet per rol aan wat die mag. Wijzigingen worden direct opgeslagen. Eigen = eigen afdeling, Onder = afdeling en onderliggende, Alles = hele organisatie.")}</p>
      <div className="matrix-wrap"><table className="matrix">
        <thead><tr><th>{t("Recht")}</th>{roles.data?.map((r) => (
          <th key={r.id} className="matrix-col">{r.name}
            {!r.is_system && <button className="btn btn-sm btn-quiet" aria-label={t("Verwijder {name}", { name: r.name })} title={t("Rol verwijderen")} onClick={() => remove(r)}>×</button>}</th>))}</tr></thead>
        <tbody>{groups.map((g) => [
          <tr key={`g-${g}`} className="matrix-group"><th colSpan={(roles.data?.length ?? 0) + 1}>{categoryLabel(g)}</th></tr>,
          ...(perms.data ?? []).filter((p) => p.category === g).map((p) => (
            <tr key={p.code} title={p.code}><td>{p.description}</td>
              {roles.data?.map((r) => {
                const grant = r.permissions.find((x) => x.code === p.code);
                return (<td key={r.id} className="matrix-cell">
                  <button type="button" role="checkbox" aria-checked={!!grant} className={`matrix-tick${grant ? " on" : ""}`}
                    aria-label={t("{perm} voor {role}", { perm: p.description, role: r.name })} onClick={() => toggle(r, p.code, !grant)}>{grant ? "✓" : "–"}</button>
                  {grant && <select className="matrix-scope" value={grant.scope} aria-label={t("bereik {perm} voor {role}", { perm: p.description, role: r.name })} title={t(scopes[grant.scope])}
                    onChange={(e) => toggle(r, p.code, true, e.target.value as Scope)}>
                    {Object.entries(scopeShort).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select>}
                </td>);
              })}</tr>))])}</tbody>
      </table></div>
    </Card>
  );
}
