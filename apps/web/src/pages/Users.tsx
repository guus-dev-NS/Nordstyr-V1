// Gebruikers: rollen toewijzen per afdeling en niveau, deactiveren, en "wie ziet wat".
import { useState } from "react";
import { api } from "../api";
import { Card, DataTable, ErrorNote, StatusPill } from "../components/ui";
import { useApi } from "../useApi";

type User = { id: string; email: string; display_name: string | null; status: string; has_logged_in: boolean };
type Assignment = { id: string; role: string; department: string | null; level: string | null };
type Opt = { id: string; name: string };
type Access = { permissions: { code: string; scope: string; department: string | null }[];
  items: { id: string; title: string | null; permission: string }[] };

type Row = { user_id: string; role: string; department: string | null };

export function Users({ id }: { id?: string }) {
  const users = useApi<User[]>("/v1/admin/users");
  const rows = useApi<Row[]>("/v1/admin/assignments");
  const [error, setError] = useState<Error | null>(null);
  const user = users.data?.find((u) => u.id === id);
  const mine = (u: User) => rows.data?.filter((r) => r.user_id === u.id) ?? [];
  const toggle = async (u: User) => {
    try { await api(`/v1/admin/users/${u.id}`, { method: "PATCH", body: { status: u.status === "active" ? "deactivated" : "active" } }); users.reload(); }
    catch (e) { setError(e as Error); }
  };
  return (
    <>
      <ErrorNote error={users.error ?? error} />
      <div className="grid2">
        <Card title={`Gebruikers${users.data ? ` (${users.data.length})` : ""}`}>
          <DataTable label="Gebruikers" rows={users.data ?? []} rowKey={(u) => u.id}
            searchText={(u) => `${u.display_name ?? ""} ${u.email} ${mine(u).map((r) => `${r.role} ${r.department ?? ""}`).join(" ")}`}
            filters={[
              { key: "active", label: "Actief", test: (u) => u.status === "active" },
              { key: "off", label: "Gedeactiveerd", test: (u) => u.status !== "active" },
              { key: "new", label: "Nog niet ingelogd", test: (u) => !u.has_logged_in }]}
            columns={[
              { key: "name", header: "Naam", render: (u) => <a className="dt-name" href={`#/admin/people/${u.id}`} aria-current={u.id === id ? "page" : undefined}>{u.display_name ?? u.email}<div className="muted">{u.email}</div></a> },
              { key: "roles", header: "Rollen", render: (u) => <span className="muted">{mine(u).map((r) => r.role).join(", ") || "—"}</span> },
              { key: "status", header: "Status", render: (u) => u.status !== "active" ? <StatusPill tone="bad">Gedeactiveerd</StatusPill>
                : !u.has_logged_in ? <StatusPill tone="warn">Nog niet ingelogd</StatusPill> : <StatusPill tone="ok">Actief</StatusPill> }]}
            rowActions={(u) => [{ label: "Rollen beheren", href: `#/admin/people/${u.id}` },
              { label: u.status === "active" ? "Deactiveren" : "Activeren", danger: u.status === "active", onClick: () => toggle(u) }]} />
        </Card>
        {user && <UserDetail key={user.id} user={user} onChange={users.reload} />}
      </div>
    </>
  );
}

function UserDetail({ user, onChange }: { user: User; onChange: () => void }) {
  const assignments = useApi<Assignment[]>(`/v1/admin/assignments?user=${user.id}`);
  const access = useApi<Access>(`/v1/admin/users/${user.id}/access`);
  const roles = useApi<Opt[]>("/v1/admin/roles");
  const depts = useApi<Opt[]>("/v1/admin/departments");
  const levels = useApi<Opt[]>("/v1/admin/levels");
  const [form, setForm] = useState({ role_id: "", department_id: "", org_level_id: "" });
  const [error, setError] = useState<Error | null>(null);
  const refresh = () => { assignments.reload(); access.reload(); };
  const call = async (path: string, method: string, body?: unknown) => {
    try { await api(path, { method, body }); refresh(); } catch (e) { setError(e as Error); }
  };
  const sel = (k: keyof typeof form, opts: Opt[] | null, label: string, empty: string) => (
    <select className="input" value={form[k]} aria-label={label} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))}>
      <option value="">{empty}</option>{opts?.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>);
  return (
    <div className="stack">
      <Card title={user.display_name ?? user.email} actions={
        <button className="btn btn-sm btn-quiet" onClick={async () => {
          await call(`/v1/admin/users/${user.id}`, "PATCH", { status: user.status === "active" ? "deactivated" : "active" }); onChange(); }}>
          {user.status === "active" ? "Deactiveren" : "Activeren"}</button>}>
        <ErrorNote error={error} />
        <h3>Rollen</h3>
        <div className="list">{assignments.data?.map((a) => (
          <div key={a.id}><span>{a.role} <span className="muted">· {a.department ?? "hele organisatie"}{a.level ? ` · ${a.level}` : ""}</span></span>
            <button className="btn btn-sm btn-quiet" onClick={() => call(`/v1/admin/assignments/${a.id}`, "DELETE")}>Intrekken</button></div>))}</div>
        <div className="row">
          {sel("role_id", roles.data, "Rol", "Kies rol")}{sel("department_id", depts.data, "Afdeling", "Hele organisatie")}{sel("org_level_id", levels.data, "Niveau", "Geen niveau")}
          <button className="btn btn-primary" disabled={!form.role_id} onClick={() => call("/v1/admin/assignments", "POST",
            { user_id: user.id, role_id: form.role_id, department_id: form.department_id || null, org_level_id: form.org_level_id || null })}>Toewijzen</button>
        </div>
      </Card>
      <Card title="Wie ziet wat">
        <div className="row">{access.data?.permissions.map((p, i) => <span key={i} className="tag tag-plain">{p.code} · {p.department ?? "org"}</span>)}</div>
        <p className="muted">{access.data?.items.length ?? 0} pagina's zichtbaar{access.data?.items.some((i) => !i.title) ? " (titels die jij niet mag lezen zijn verborgen)" : ""}.</p>
        <div className="list">{access.data?.items.filter((i) => i.title).map((i) => (
          <div key={i.id}><span>{i.title}</span><span className="tag tag-line">{i.permission}</span></div>))}</div>
      </Card>
    </div>
  );
}
