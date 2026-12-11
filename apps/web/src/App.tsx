// App-shell: inloggen, navigatie en routes. Beheeritems alleen bij access.manage (de API dwingt dat ook af).
import { useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { ApiError, type Me } from "./api";
import { isPlatformAdmin, onSession, signInWithMicrosoft, signOut, supabase } from "./auth";
import { Bell } from "./components/Bell";
import { ErrorNote } from "./components/ui";
import { AiModel } from "./pages/AiModel";
import { Agents } from "./pages/Agents";
import { Audit } from "./pages/Audit";
import { Capture } from "./pages/Capture";
import { CaptureOverview } from "./pages/CaptureOverview";
import { Connect } from "./pages/Connect";
import { Consent } from "./pages/Consent";
import { GovernOverview } from "./pages/GovernOverview";
import { Home } from "./pages/Home";
import { DrawProcess } from "./pages/DrawProcess";
import { Deliveries } from "./pages/Deliveries";
import { DeliverOverview } from "./pages/DeliverOverview";
import { Library } from "./pages/Library";
import { Platform } from "./pages/Platform";
import { Proposals } from "./pages/Proposals";
import { Trust } from "./pages/Trust";
import { Roles } from "./pages/Roles";
import { Reference } from "./pages/Reference";
import { Structure } from "./pages/Structure";
import { Users } from "./pages/Users";
import { go, useRoute } from "./router";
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
        <Logo />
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
  // Teller: voorstellen die op beoordeling wachten (de API geeft alleen wat de gebruiker mag beoordelen).
  const waiting = useApi<unknown[]>("/v1/proposals").data?.length ?? 0;
  const [theme, setTheme] = useState(() => localStorageGet("ns-theme") ?? "light");
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorageSet("ns-theme", theme); }, [theme]);
  // Mobiel: hoofdmenu als lade; sluit bij elke navigatie en met Escape.
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => { setNavOpen(false); }, [route.join("/")]);
  useEffect(() => {
    if (!navOpen) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setNavOpen(false); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [navOpen]);
  // Hoofdmenu als accordeon: één pijler tegelijk open; de pijler van de huidige pagina klapt vanzelf open.
  const activePillar = PILLARS.find(g => g.items.some(([h]) => h === route[0]))?.id ?? null;
  const [openPillar, setOpenPillar] = useState<string | null>(activePillar);
  useEffect(() => { if (activePillar) setOpenPillar(activePillar); }, [activePillar]);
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
  const can = me.data?.can;
  const link = (href: string, label: string, active: boolean, icon?: ReactNode) =>
    <a key={href} className={icon ? "navitem" : "navitem sub"} href={`#/${href}`} aria-current={active ? "page" : undefined}>
      {icon ? <span className="l">{icon}{label}</span> : label}
      {href === "proposals" && waiting > 0 && <span className="count" aria-label={`${waiting} wachten op beoordeling`}>{waiting}</span>}</a>;
  const tab = (href: string, label: string, active: boolean) =>
    <a className="tab" href={`#/${href}`} aria-current={active ? "page" : undefined}>{label}</a>;
  const settingsHome = can?.access_manage ? "admin/users" : can?.tenant_settings ? "admin/ai-model" : can?.audit_read ? "admin/audit" : "admin/reference";
  const name = me.data?.display_name ?? me.data?.email;
  return (
    <div className="app" data-nav={navOpen ? "open" : "closed"}>
      <nav className="nav" id="hoofdnav" aria-label="Hoofdnavigatie">
        <a className="brand" href="#/home" aria-label="NordStyr, naar de startpagina"><Logo /></a>
        {/* Hoofdmenu volgt de drie pijlers (besluit Guus 9 dec 2026); beheer zit apart onder Instellingen. */}
        {PILLARS.map(g => (
          <div className="navgroup" key={g.id}>
            <button type="button" className="navhead" aria-expanded={openPillar === g.id} aria-controls={`nav-${g.id}`}
              onClick={() => { setOpenPillar(openPillar === g.id ? null : g.id); if (g.home) go(g.home); }}>
              <span className="l"><Icon d={g.icon} />{g.id}</span><span className="chev" aria-hidden="true" />
            </button>
            {openPillar === g.id && <div className="navsub" id={`nav-${g.id}`}>{g.items.map(([href, label]) => link(href, label, section === href))}</div>}
          </div>
        ))}
        <div className="navfoot">
          {platform && link("platform", "Platform", section === "platform", <Icon d={ICON.lock} />)}
          {/* Eigenaren van richtlijnen & bronnen beheren hun onderwerpen onder Instellingen, ook zonder beheerrechten. */}
          {(can?.access_manage || can?.tenant_settings || can?.audit_read || can?.reference_owner) &&
            link(settingsHome, "Instellingen", section === "admin", <Icon d={ICON.gear} />)}
        </div>
      </nav>
      <div className="scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />
      <div className="content">
        <header className="top">
          <button className="btn btn-sm btn-quiet burger" onClick={() => setNavOpen(!navOpen)} aria-expanded={navOpen}
            aria-controls="hoofdnav" aria-label={navOpen ? "Menu sluiten" : "Menu openen"}>
            <svg className="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d={navOpen ? "M3.5 3.5l9 9M12.5 3.5l-9 9" : "M2.5 4.5h11M2.5 8h11M2.5 11.5h11"} /></svg>
          </button>
          <div className="crumbs">{crumbsFor(section).map((c, i, all) =>
            <span key={i} className={i === all.length - 1 ? "cur" : undefined}>{c}</span>)}</div>
          <div className="tools">
            <Bell />
            <button className="btn btn-sm btn-quiet" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              aria-label="Wissel tussen licht en donker">{theme === "dark" ? "Licht" : "Donker"}</button>
            <details className="menu">
              <summary className="btn btn-sm btn-quiet">{name ?? "Account"}</summary>
              <div className="menu-pop card">
                {me.data?.email && <span className="muted">{me.data.email}</span>}
                <button className="btn btn-sm btn-secondary" onClick={() => signOut()}>Uitloggen</button>
              </div>
            </details>
          </div>
        </header>
        <main className="main">
          <ErrorNote error={me.error} />
          {section === "home" && <Home />}
          {section === "library" && <Library id={a} describe={b === "beschrijf"} />}
          {section === "connect" && <Connect />}
          {section === "deliver" && <DeliverOverview />}
          {section === "govern" && <GovernOverview filter={a} />}
          {section === "deliveries" && <Deliveries />}
          {section === "proposals" && <Proposals node={a} version={b} />}
          {section === "capture" && <CaptureOverview />}
          {section === "import" && (a === "teken" ? <DrawProcess /> : <Capture />)}
          {section === "platform" && platform && <Platform id={a} />}
          {section === "admin" && <div className="settings">
            <div className="head"><h1>Instellingen</h1></div>
            <nav className="tabs" aria-label="Instellingen">
              {can?.access_manage && <>{tab("admin/users", "Gebruikers", a === "users")}
                {tab("admin/roles", "Rollen en rechten", a === "roles")}
                {tab("admin/structure", "Organisatie", a === "structure")}</>}
              {tab("admin/reference", "Richtlijnen & bronnen", a === "reference")}
              {can?.tenant_settings && tab("admin/ai-model", "AI-model", a === "ai-model")}
              {can?.tenant_settings && tab("admin/agents", "AI-agents", a === "agents")}
              {can?.audit_read && tab("admin/audit", "Audit trail", a === "audit")}
            </nav>
            {a === "users" && <Users id={b} />}
            {a === "roles" && <Roles />}
            {a === "structure" && <Structure />}
            {a === "reference" && <Reference cabinet={b} item={route[3]} />}
            {a === "ai-model" && <AiModel />}
            {a === "agents" && <Agents />}
            {a === "audit" && <Audit />}
          </div>}
        </main>
      </div>
    </div>
  );
}

// Iconen en beeldmerk uit prototype v18 (lijnen in currentColor, dus kleur volgt het thema).
const ICON = {
  cap: "M8 2.5v3M8 10.5v3M2.5 8h3M10.5 8h3M8 6.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z",
  gov: "M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4zM5.8 8l1.5 1.5L10.5 6",
  ask: "M3 8a5 5 0 1 1 2 4l-2.5 1 .8-2.3A5 5 0 0 1 3 8z",
  lock: "M4.5 7.5h7v6h-7zM6 7.5V5.5a2 2 0 0 1 4 0v2",
  gear: "M8 5.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4",
};
const Icon = ({ d }: { d: string }) =>
  <svg className="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d={d} /></svg>;
const Logo = () => (
  <span className="logo">
    <svg className="mark" width="22" height="22" viewBox="2 2 20 20" aria-hidden="true">
      <line x1="12" y1="15" x2="12" y2="19.5" /><line x1="9" y1="12" x2="4.5" y2="12" /><line x1="15" y1="12" x2="19.5" y2="12" />
      <line className="north" x1="12" y1="9" x2="12" y2="4.5" />
    </svg>
    <span className="wordmark">nordstyr</span>
  </span>
);

const PILLARS: { id: string; icon: string; home?: string; items: [string, string][] }[] = [
  { id: "Capture", icon: ICON.cap, home: "capture", items: [["import", "Kennis vastleggen"]] },
  { id: "Govern", icon: ICON.gov, home: "govern", items: [["proposals", "Voorstellen"], ["library", "Kennisbank"]] },
  { id: "Deliver", icon: ICON.ask, home: "deliver", items: [["connect", "AI koppelen"], ["deliveries", "Leveringslog"]] },
];
function crumbsFor(section: string | undefined): string[] {
  if (section === "home") return ["Start"];
  if (section === "capture") return ["Capture"];
  if (section === "deliver") return ["Deliver"];
  if (section === "govern") return ["Govern"];
  if (section === "admin") return ["Instellingen"];
  if (section === "platform") return ["Platform"];
  for (const g of PILLARS) { const it = g.items.find(([h]) => h === section); if (it) return [g.id, it[1]]; }
  return [];
}

function localStorageGet(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
function localStorageSet(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* privémodus */ } }
