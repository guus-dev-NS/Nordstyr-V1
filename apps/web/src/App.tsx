// App-shell: inloggen, navigatie en routes. Beheeritems alleen bij access.manage (de API dwingt dat ook af).
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { ApiError, type Me } from "./api";
import { onSession, signInWithMicrosoft, signOut, supabase } from "./auth";
import { ErrorNote } from "./components/ui";
import { Connect } from "./pages/Connect";
import { Consent } from "./pages/Consent";
import { Library } from "./pages/Library";
import { Proposals } from "./pages/Proposals";
import { Roles } from "./pages/Roles";
import { Structure } from "./pages/Structure";
import { Users } from "./pages/Users";
import { useRoute } from "./router";
import { useApi } from "./useApi";

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => onSession(setSession), []);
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
      </div>
    </main>
  );
}

function Shell() {
  const route = useRoute();
  const me = useApi<Me>("/v1/me");
  const [theme, setTheme] = useState(() => localStorageGet("ns-theme") ?? "light");
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorageSet("ns-theme", theme); }, [theme]);

  if (me.error instanceof ApiError && me.error.status === 401) {
    return <main className="center"><div className="login card"><h1>Geen toegang</h1>
      <p className="muted">Je organisatie is niet aangesloten of je account is niet actief.</p>
      <button className="btn btn-secondary" onClick={() => signOut()}>Uitloggen</button></div></main>;
  }
  const [section, a, b] = route;
  const link = (href: string, label: string, active: boolean) =>
    <a className="navitem" href={`#/${href}`} aria-current={active ? "page" : undefined}>{label}</a>;
  return (
    <div className="app">
      <nav className="nav" aria-label="Hoofdnavigatie">
        <a className="wordmark" href="#/library">nordstyr</a>
        <div className="navlist">{link("library", "Bibliotheek", section === "library")}
          {link("proposals", "Voorstellen", section === "proposals")}
          {link("connect", "AI koppelen", section === "connect")}</div>
        {me.data?.can.access_manage && (<>
          <div className="navgrp">Beheer</div>
          <div className="navlist">
            {link("admin/users", "Gebruikers", a === "users")}
            {link("admin/roles", "Rollen en rechten", a === "roles")}
            {link("admin/structure", "Organisatie", a === "structure")}
          </div></>)}
        <div className="navfoot">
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
        {section === "proposals" && <Proposals node={a} version={b} />}
        {section === "admin" && a === "users" && <Users id={b} />}
        {section === "admin" && a === "roles" && <Roles />}
        {section === "admin" && a === "structure" && <Structure />}
      </main>
    </div>
  );
}

function localStorageGet(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
function localStorageSet(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* privémodus */ } }
