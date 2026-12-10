// App-shell: inloggen, navigatie en routes. Beheeritems alleen bij access.manage (de API dwingt dat ook af).
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { ApiError, type Me } from "./api";
import { isPlatformAdmin, onSession, signInWithMicrosoft, signOut, supabase } from "./auth";
import { ErrorNote } from "./components/ui";
import { AiModel } from "./pages/AiModel";
import { Audit } from "./pages/Audit";
import { Capture } from "./pages/Capture";
import { Connect } from "./pages/Connect";
import { Consent } from "./pages/Consent";
import { Deliveries } from "./pages/Deliveries";
import { Library } from "./pages/Library";
import { Platform } from "./pages/Platform";
import { Proposals } from "./pages/Proposals";
import { Trust } from "./pages/Trust";
import { Roles } from "./pages/Roles";
import { Structure } from "./pages/Structure";
import { Users } from "./pages/Users";
import { useRoute } from "./router";
import { useApi } from "./useApi";

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => onSession(setSession), []);
  // Trust center is openbaar: geen login nodig.
  if (window.location.pathname === "/trust") return <Trust />;
  if (session === undefined) return null;
  if (!session) return <Login />;
  // Toestemming voor een AI-toepassing (OAuth via Supabase Auth): eigen pad, buiten de hash-router.
  if (window.location.pathname === "/oauth/consent") return <Consent />;
  return <Shell />;
}

function Login() {
  return (
    <main className="center">
      <div className="login card">
        <span className="wordmark">nordstyr</span>
        <h1>Inloggen</h1>
        <p className="muted">Log in met het werkaccount van je organisatie.</p>
        {supabase
          ? <button className="btn btn-primary" onClick={() => signInWithMicrosoft()}>Inloggen met Microsoft</button>
          : <div className="notice notice-error">Configuratie ontbreekt: zet VITE_SUPABASE_URL en VITE_SUPABASE_PUBLISHABLE_KEY.</div>}
        <a className="muted" href="/trust">Trust center</a>
      </div>
    </main>
  );
}

function Shell() {
  const route = useRoute();
  const me = useApi<Me>("/v1/me");
  const [theme, setTheme] = useState(() => localStorageGet("ns-theme") ?? "light");
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorageSet("ns-theme", theme); }, [theme]);
  const [platform, setPlatform] = useState(false);
  useEffect(() => { isPlatformAdmin().then(setPlatform); }, []);

  // Team NordStyr zonder eigen tenant-account: alleen het platformscherm.
  if (me.error instanceof ApiError && me.error.status === 401 && platform) {
    return <main className="main"><div className="row"><span className="wordmark">nordstyr</span><span className="spacer" />
      <button className="btn btn-sm btn-quiet" onClick={() => signOut()}>Uitloggen</button></div>
      <Platform id={route[0] === "platform" ? route[1] : undefined} /></main>;
  }
  if (me.error instanceof ApiError && me.error.status === 401) {
    return <main className="center"><div className="login card"><h1>Geen toegang</h1>
      <p className="muted">Je organisatie is niet aangesloten of je account is niet actief.</p>
      <button className="btn btn-secondary" onClick={() => signOut()}>Uitloggen</button></div></main>;
  }
  const [section, a, b] = route;
  const link = (href: string, label: string, active: boolean) =>
    <a className="navitem" href={`#/${href}`} aria-current={active ? "page" : undefined}>{label}</a>;
  const can = me.data?.can;
  const tab = (href: string, label: string, active: boolean) =>
    <a className="tab" href={`#/${href}`} aria-current={active ? "page" : undefined}>{label}</a>;
  return (
    <div className="app">
      <nav className="nav" aria-label="Hoofdnavigatie">
        <a className="wordmark" href="#/library">nordstyr</a>
        {/* Hoofdmenu volgt de drie pijlers (besluit Guus 9 dec 2026); beheer zit apart onder Instellingen. */}
        <div className="navgrp">Capture</div>
        <div className="navlist">{link("capture", "Kennis vastleggen", section === "capture")}</div>
        <div className="navgrp">Govern</div>
        <div className="navlist">{link("proposals", "Voorstellen", section === "proposals")}
          {link("library", "Bibliotheek", section === "library")}</div>
        <div className="navgrp">Deliver</div>
        <div className="navlist">{link("connect", "AI koppelen", section === "connect")}
          {link("deliveries", "Leveringslog", section === "deliveries")}</div>
        <div className="navfoot">
          {platform && <div className="navlist">{link("platform", "Platform", section === "platform")}</div>}
          {(can?.access_manage || can?.tenant_settings || can?.audit_read) &&
            <div className="navlist">{link(can.access_manage ? "admin/users" : can.tenant_settings ? "admin/ai-model" : "admin/audit", "Instellingen", section === "admin")}</div>}
          <span>{me.data?.display_name ?? me.data?.email}</span>
          <div className="row">
            <button className="btn btn-sm btn-quiet" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? "Licht" : "Donker"}</button>
            <button className="btn btn-sm btn-quiet" onClick={() => signOut()}>Uitloggen</button>
          </div>
        </div>
      </nav>
      <main className="main">
        <ErrorNote error={me.error} />
        {section === "library" && <Library id={a} />}
        {section === "connect" && <Connect />}
        {section === "deliveries" && <Deliveries />}
        {section === "proposals" && <Proposals node={a} version={b} />}
        {section === "capture" && <Capture />}
        {section === "platform" && platform && <Platform id={a} />}
        {section === "admin" && <nav className="tabs" aria-label="Instellingen">
          {can?.access_manage && <>{tab("admin/users", "Gebruikers", a === "users")}
            {tab("admin/roles", "Rollen en rechten", a === "roles")}
            {tab("admin/structure", "Organisatie", a === "structure")}</>}
          {can?.tenant_settings && tab("admin/ai-model", "AI-model", a === "ai-model")}
          {can?.audit_read && tab("admin/audit", "Audit trail", a === "audit")}
        </nav>}
        {section === "admin" && a === "users" && <Users id={b} />}
        {section === "admin" && a === "roles" && <Roles />}
        {section === "admin" && a === "structure" && <Structure />}
        {section === "admin" && a === "ai-model" && <AiModel />}
        {section === "admin" && a === "audit" && <Audit />}
      </main>
    </div>
  );
}

function localStorageGet(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
function localStorageSet(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* privémodus */ } }
