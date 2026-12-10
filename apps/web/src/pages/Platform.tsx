// Platformbeheer voor team NordStyr: pilotklant aansluiten (tenant + eerste beheerder + Entra-koppeling),
// modules, plan en limieten, pauzeren, exporteren en wissen. Klanten zien dit scherm en de API niet.
import { useEffect, useState } from "react";
import { api, download } from "../api";
import { Card, ErrorNote, Field } from "../components/ui";
import { go } from "../router";
import { useApi } from "../useApi";

type Tenant = { id: string; name: string; status: "active" | "suspended"; plan: string; limits: { max_users?: number };
  active_users: number; modules: string[]; identity_providers: string[]; created_at: string };
type Module = { code: string; kind: string; name: string; is_default: boolean };
const kindLabel: Record<string, string> = { governance: "Kennismodel", identity: "Inloggen", connector: "Koppelingen" };

export function Platform({ id }: { id?: string }) {
  const tenants = useApi<Tenant[]>("/platform/tenants");
  const tenant = tenants.data?.find((t) => t.id === id);
  return (
    <>
      <div className="head"><h1>Platform</h1><span className="tag tag-plain">alleen team NordStyr</span></div>
      <ErrorNote error={tenants.error} />
      <div className="grid2">
        <div className="stack">
          <Card title="Klanten">
            {tenants.data?.length === 0 && <p className="muted">Nog geen klanten.</p>}
            <div className="list">{tenants.data?.map((t) => (
              <a key={t.id} href={`#/platform/${t.id}`} aria-current={t.id === id ? "page" : undefined}>
                <span>{t.name}<div className="muted">{t.plan} · {t.active_users}{t.limits.max_users ? `/${t.limits.max_users}` : ""} gebruikers</div></span>
                {t.status !== "active" && <span className="tag tag-revise">gepauzeerd</span>}
              </a>))}</div>
          </Card>
          <NewTenant onDone={(nid) => { tenants.reload(); go(`platform/${nid}`); }} />
        </div>
        {tenant && <TenantDetail key={tenant.id} t={tenant} onChange={tenants.reload} />}
      </div>
    </>
  );
}

function NewTenant({ onDone }: { onDone: (id: string) => void }) {
  const [f, setF] = useState({ name: "", adminEmail: "", adminName: "", entra: "" });
  const [error, setError] = useState<Error | null>(null);
  const create = async () => {
    setError(null);
    try {
      const r = await api<{ id: string }>("/platform/tenants", { method: "POST", body: { name: f.name.trim(), adminEmail: f.adminEmail.trim(),
        ...(f.adminName.trim() ? { adminName: f.adminName.trim() } : {}), ...(f.entra.trim() ? { idpType: "entra", idpRef: f.entra.trim() } : {}) } });
      setF({ name: "", adminEmail: "", adminName: "", entra: "" }); onDone(r.id);
    } catch (e) { setError(e as Error); }
  };
  return (
    <Card title="Pilotklant aansluiten">
      <ErrorNote error={error} />
      <p className="muted">Maakt de organisatie aan met standaardniveaus, een hoofdafdeling, vier startrollen en de eerste Tenantbeheerder.
        Met het Entra-tenant-ID van de klant kunnen hun medewerkers direct inloggen met Microsoft.</p>
      <Field label="Organisatie"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="E-mail eerste beheerder"><input className="input" type="email" value={f.adminEmail} onChange={(e) => setF({ ...f, adminEmail: e.target.value })} /></Field>
      <Field label="Naam beheerder (optioneel)"><input className="input" value={f.adminName} onChange={(e) => setF({ ...f, adminName: e.target.value })} /></Field>
      <Field label="Entra-tenant-ID van de klant (optioneel)"><input className="input mono" placeholder="00000000-0000-0000-0000-000000000000" value={f.entra} onChange={(e) => setF({ ...f, entra: e.target.value })} /></Field>
      <div><button className="btn btn-primary" disabled={!f.name.trim() || !f.adminEmail.includes("@")} onClick={create}>Aansluiten</button></div>
    </Card>
  );
}

function TenantDetail({ t, onChange }: { t: Tenant; onChange: () => void }) {
  const modules = useApi<Module[]>("/platform/modules");
  const [plan, setPlan] = useState({ plan: t.plan, max: t.limits.max_users?.toString() ?? "" });
  const [idp, setIdp] = useState({ kind: "entra", ref: "" });
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<Error | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setError(null); setMsg(null);
    try { await fn(); if (done) setMsg(done); onChange(); } catch (e) { setError(e as Error); }
  };
  const base = `/platform/tenants/${t.id}`;
  return (
    <div className="stack">
      <Card title={t.name} actions={<span className={`tag ${t.status === "active" ? "tag-ok" : "tag-revise"}`}>{t.status === "active" ? "actief" : "gepauzeerd"}</span>}>
        <ErrorNote error={error ?? modules.error} />
        {msg && <div className="notice">{msg}</div>}
        <div className="muted">Aangesloten {new Date(t.created_at).toLocaleDateString("nl-NL")} · {t.active_users} actieve gebruikers</div>
        <div className="row">
          <Field label="Plan"><select className="input" value={plan.plan} onChange={(e) => setPlan({ ...plan, plan: e.target.value })}>
            {["pilot", "standard", "enterprise"].map((p) => <option key={p} value={p}>{p}</option>)}</select></Field>
          <Field label="Max. gebruikers"><input className="input" type="number" min={1} value={plan.max} onChange={(e) => setPlan({ ...plan, max: e.target.value })} /></Field>
          <button className="btn btn-secondary" onClick={() => act(() => api(`${base}/plan`, { method: "PUT",
            body: { plan: plan.plan, limits: plan.max ? { max_users: Number(plan.max) } : {} } }), "Plan opgeslagen.")}>Opslaan</button>
        </div>
      </Card>
      <AiLimits tenantId={t.id} />
      <Card title="Modules">
        {modules.data && [...new Set(modules.data.map((m) => m.kind))].map((kind) => [kind, modules.data!.filter((m) => m.kind === kind)] as const).map(([kind, ms]) => (
          <div key={kind} className="stack">
            <h3>{kindLabel[kind] ?? kind}</h3>
            {ms.map((m) => (
              <label key={m.code} className="row"><input type="checkbox" checked={t.modules.includes(m.code)}
                onChange={(e) => act(() => api(`${base}/modules/${m.code}`, { method: "PUT", body: { enabled: e.target.checked } }))} />
                <span>{m.name} <span className="muted mono">{m.code}</span></span></label>))}
          </div>))}
      </Card>
      <Card title="Inlogkoppelingen">
        {!t.identity_providers.length && <p className="muted">Nog geen koppeling: niemand van deze klant kan inloggen.</p>}
        <div className="row">{t.identity_providers.map((p) => <span key={p} className="tag tag-plain mono">{p}</span>)}</div>
        <div className="row">
          <select className="input" aria-label="Soort" value={idp.kind} onChange={(e) => setIdp({ ...idp, kind: e.target.value })}>
            <option value="entra">Microsoft Entra (tenant-ID)</option><option value="google">Google Workspace (domein)</option><option value="saml">SAML (SSO-provider-ID)</option></select>
          <input className="input mono" aria-label="Kenmerk" value={idp.ref} onChange={(e) => setIdp({ ...idp, ref: e.target.value })} />
          <button className="btn btn-secondary" disabled={!idp.ref.trim()} onClick={() => act(async () => {
            await api(`${base}/identity-providers`, { method: "POST", body: { kind: idp.kind, ref: idp.ref.trim() } }); setIdp({ ...idp, ref: "" });
          }, "Koppeling toegevoegd.")}>Koppelen</button>
        </div>
      </Card>
      <Card title="Beheer">
        <div className="row">
          <button className="btn btn-secondary" onClick={() => act(() => download(`${base}/export`, `${t.name}-export.json`))}>Alle data exporteren (JSON)</button>
          <button className="btn btn-secondary" onClick={() => act(() => api(`${base}/status`, { method: "PUT", body: { status: t.status === "active" ? "suspended" : "active" } }))}>
            {t.status === "active" ? "Pauzeren" : "Weer activeren"}</button>
        </div>
        {t.status === "suspended" && (
          <div className="stack">
            <p className="muted">Wissen verwijdert alle data van deze klant definitief, ook de audit trail. Typ de naam om te bevestigen.</p>
            <div className="row">
              <input className="input" aria-label="Naam ter bevestiging" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              <button className="btn btn-primary" disabled={confirm !== t.name} onClick={() => act(async () => {
                await api(base, { method: "DELETE", body: { confirmName: confirm } }); go("platform");
              })}>Definitief wissen</button>
            </div>
          </div>)}
      </Card>
    </div>
  );
}

type AiRow = { tenant_id: string; daily_tenant: number; daily_user_max: number; used_today: string | number; used_30d: string | number; blocked_30d: string | number; rate_user_min: number; rate_tenant_min: number };

/** AI-plafonds per klant: totaal per dag en maximum per gebruiker (de klantbeheerder kiest daaronder). Alleen aantallen, nooit inhoud. */
function AiLimits({ tenantId }: { tenantId: string }) {
  const ai = useApi<AiRow[]>("/platform/ai");
  const row = ai.data?.find((r) => r.tenant_id === tenantId);
  const [f, setF] = useState({ tenant: "", user: "", rUser: "", rTenant: "" });
  const [error, setError] = useState<Error | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (row) setF({ tenant: String(row.daily_tenant), user: String(row.daily_user_max), rUser: String(row.rate_user_min), rTenant: String(row.rate_tenant_min) }); },
    [row?.daily_tenant, row?.daily_user_max, row?.rate_user_min, row?.rate_tenant_min]);
  async function save() {
    setError(null); setSaved(false);
    try {
      await api(`/platform/tenants/${tenantId}/ai-limits`, { method: "PUT", body: { daily_tenant: Number(f.tenant), daily_user_max: Number(f.user) } });
      await api(`/platform/tenants/${tenantId}/rate-limits`, { method: "PUT", body: { per_user_min: Number(f.rUser), per_tenant_min: Number(f.rTenant) } });
      setSaved(true); ai.reload();
    } catch (e) { setError(e as Error); }
  }
  return (
    <Card title="AI-limieten">
      <ErrorNote error={ai.error ?? error} />
      {row && <p className="muted">Vandaag {Number(row.used_today)} aanroepen · laatste 30 dagen {Number(row.used_30d)} (geblokkeerd: {Number(row.blocked_30d)})</p>}
      <div className="row">
        <Field label="Per dag, hele organisatie"><input className="input" type="number" min={0} value={f.tenant} onChange={(e) => setF({ ...f, tenant: e.target.value })} /></Field>
        <Field label="Max. per gebruiker per dag"><input className="input" type="number" min={0} value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })} /></Field>
      </div>
      <div className="row">
        <Field label="Verzoeken per minuut, per gebruiker"><input className="input" type="number" min={1} value={f.rUser} onChange={(e) => setF({ ...f, rUser: e.target.value })} /></Field>
        <Field label="Verzoeken per minuut, hele organisatie"><input className="input" type="number" min={1} value={f.rTenant} onChange={(e) => setF({ ...f, rTenant: e.target.value })} /></Field>
        <button className="btn btn-secondary" disabled={Object.values(f).some((v) => v === "")} onClick={save}>Opslaan</button>
        {saved && <span className="muted">Opgeslagen.</span>}
      </div>
    </Card>
  );
}
