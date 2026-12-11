// App-shell: inloggen, navigatie en routes. Beheeritems alleen bij access.manage (de API dwingt dat ook af).
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { ApiError, type Me, type Page } from "./api";
import { isPlatformAdmin, onSession, signInWithMicrosoft, signOut, supabase } from "./auth";
import { Bell } from "./components/Bell";
import { ErrorNote } from "./components/ui";
import { useT } from "./i18n";
import { setPrefs, usePrefs } from "./prefs";
import { System } from "./pages/System";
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
import { AiExposure } from "./pages/AiExposure";
import { Deliveries } from "./pages/Deliveries";
import { DeliverOverview } from "./pages/DeliverOverview";
import { Library } from "./pages/Library";
import { Platform } from "./pages/Platform";
import { Proposals } from "./pages/Proposals";
import { Trust } from "./pages/Trust";
import { People } from "./pages/PeopleRights";
import { Reference } from "./pages/Reference";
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
  const libId = route[0] === "library" ? route[1] : undefined;
  const libPage = useApi<Page>(libId ? `/v1/nodes/${libId}` : null);
  // Teller: voorstellen die op beoordeling wachten (de API geeft alleen wat de gebruiker mag beoordelen).
  const waiting = useApi<unknown[]>("/v1/proposals").data?.length ?? 0;
  const t = useT();
  const prefs = usePrefs();
  const isDark = document.documentElement.dataset.theme === "dark";
  // Mobiel: hoofdmenu als lade; sluit bij elke navigatie en met Escape.
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => { setNavOpen(false); }, [route.join("/")]);
  useEffect(() => {
    if (!navOpen) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setNavOpen(false); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [navOpen]);
  // Submenu (tweede kolom) in- of uitklappen; keuze blijft bewaard.
  const [subOpen, setSubOpen] = useState(() => localStorageGet("ns-sub") !== "closed");
  useEffect(() => { localStorageSet("ns-sub", subOpen ? "open" : "closed"); }, [subOpen]);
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
  const crumbs = section === "import" && a === "teken" ? [P("Capture", "#/capture"), P("Proces tekenen", "#/import/teken")] : crumbsFor(section, libId ? libPage.data?.trail : undefined);
  const sub = (href: string, label: string, active: boolean, count = 0) =>
    <a key={href} className="subitem" href={`#/${href}`} aria-current={active ? "page" : undefined}>
      <span>{t(label)}</span>{count > 0 && <span className="count" aria-label={`${count} wachten op beoordeling`}>{count}</span>}</a>;
  const settingsHome = can?.access_manage ? "admin/people" : can?.tenant_settings ? "admin/ai-model" : can?.audit_read ? "admin/audit" : can?.reference_owner ? "admin/reference" : "admin/system";
  const name = me.data?.display_name ?? me.data?.email;
  const rs = railOf(section);
  const railLabel = t(rs === "admin" ? "Instellingen" : RAIL.find(r => r.id === rs)?.label ?? "");
  const rail = (id: string, label: string, home: string, d: string, active: boolean) =>
    <a key={id} className="railitem" href={`#/${home}`} aria-current={active ? "page" : undefined}>
      <Icon d={d} size={22} /><span>{t(label)}</span>
      {id === "govern" && waiting > 0 && <span className="dot" aria-hidden="true" />}</a>;
  const subItems = (() => {
    if (rs === "capture") return [sub("capture", "Overzicht", section === "capture"), sub("import", "Kennis vastleggen", section === "import" && a !== "teken"),
      sub("import/teken", "Proces tekenen", section === "import" && a === "teken")];
    if (rs === "govern") return [sub("govern", "Overzicht", section === "govern"), sub("library", "Kennisbank", section === "library"),
      sub("proposals", "Voorstellen", section === "proposals", waiting)];
    if (rs === "deliver") return [sub("deliver", "Overzicht", section === "deliver"), sub("connect", "AI koppelen", section === "connect"),
      ...(can?.access_manage ? [sub("ai-exposure", "Wat AI krijgt", section === "ai-exposure")] : []),
      sub("deliveries", "Leveringslog", section === "deliveries")];
    if (rs === "admin") return [
      ...(can?.access_manage ? [sub("admin/people", "Mensen & rechten", a === "people")] : []),
      sub("admin/reference", "Richtlijnen & bronnen", a === "reference"),
      ...(can?.tenant_settings ? [sub("admin/ai-model", "AI-model", a === "ai-model"), sub("admin/agents", "AI-agents", a === "agents")] : []),
      ...(can?.audit_read ? [sub("admin/audit", "Audit trail", a === "audit")] : []),
      sub("admin/system", "Systeem", a === "system")];
    return [];
  })();
  return (
    <div className="app" data-nav={navOpen ? "open" : "closed"}>
      <div className="nav" id="hoofdnav" data-sub={subOpen ? "open" : "closed"}>
        {/* Iconenbalk: pijlers Capture / Govern / Deliver plus Kennisbank (besluit Guus 11 dec 2026); beheer onderaan. */}
        <nav className="rail" aria-label={t("Hoofdnavigatie")}>
          <a className="brand" href="#/home" aria-label="Start" title="Start" aria-current={rs === "home" ? "page" : undefined}><Mark /></a>
          {RAIL.map(r => rail(r.id, r.label, r.home, r.icon, rs === r.id))}
          <span className="rail-gap" />
          {platform && rail("platform", "Platform", "platform", ICON.lock, rs === "platform")}
          {/* Eigenaren van richtlijnen & bronnen beheren hun onderwerpen onder Instellingen, ook zonder beheerrechten. */}
          {rail("admin", "Instellingen", settingsHome, ICON.gear, rs === "admin")}
        </nav>
        {subItems.length > 0 && <nav className="subnav" aria-label={`Menu ${railLabel}`}>
          <span className="sub-title">{railLabel}</span>
          {subItems}
          <button type="button" className="sub-toggle" onClick={() => setSubOpen(false)} aria-label="Submenu inklappen">
            <svg className="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3v10M13 8H6M9 5L6 8l3 3" /></svg></button>
        </nav>}
        {subItems.length > 0 && !subOpen && <button type="button" className="sub-open" onClick={() => setSubOpen(true)} aria-label="Submenu uitklappen">
          <svg className="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 3v10M3 8h7M7 5l3 3-3 3" /></svg></button>}
      </div>
      <div className="scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />
      <div className="content">
        <header className="top">
          <button className="btn btn-sm btn-quiet burger" onClick={() => setNavOpen(!navOpen)} aria-expanded={navOpen}
            aria-controls="hoofdnav" aria-label={navOpen ? "Menu sluiten" : "Menu openen"}>
            <svg className="icon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d={navOpen ? "M3.5 3.5l9 9M12.5 3.5l-9 9" : "M2.5 4.5h11M2.5 8h11M2.5 11.5h11"} /></svg>
          </button>
          <nav className="crumbs" aria-label={t("Waar je bent")}>{crumbs.map((c, i, all) => i === all.length - 1 || !c.href
            ? <span key={i} className="cur" aria-current="page">{t(c.label)}</span>
            : <a key={i} href={c.href}>{t(c.label)}</a>)}</nav>
          <div className="tools">
            <Bell />
            <button className="btn btn-sm btn-quiet" onClick={() => setPrefs({ theme: isDark ? "light" : "dark" })}
              aria-label="Wissel tussen licht en donker" data-theme-pref={prefs.theme}>{t(isDark ? "Licht" : "Donker")}</button>
            <details className="menu">
              <summary className="btn btn-sm btn-quiet">{name ?? t("Account")}</summary>
              <div className="menu-pop card">
                {me.data?.email && <span className="muted">{me.data.email}</span>}
                <button className="btn btn-sm btn-secondary" onClick={() => signOut()}>{t("Uitloggen")}</button>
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
          {section === "ai-exposure" && <AiExposure tab={a} />}
          {section === "proposals" && <Proposals node={a} version={b} />}
          {section === "capture" && <CaptureOverview />}
          {section === "import" && (a === "teken" ? <DrawProcess /> : <Capture />)}
          {section === "platform" && platform && <Platform id={a} />}
          {section === "admin" && <div className="settings">
            {(a === "reference" || a === "audit") && <div className="head"><h1>Instellingen</h1></div>}
            {a === "people" && <People id={b} />}
            {a === "reference" && <Reference cabinet={b} item={route[3]} />}
            {a === "ai-model" && <AiModel tab={b} />}
            {a === "agents" && <Agents />}
            {a === "audit" && <Audit />}
            {a === "system" && <System />}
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
const Icon = ({ d, size = 16 }: { d: string; size?: number }) =>
  <svg className="icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true"><path d={d} /></svg>;
const Mark = () => (
  <svg className="mark" width="26" height="26" viewBox="2 2 20 20" aria-hidden="true">
    <line x1="12" y1="15" x2="12" y2="19.5" /><line x1="9" y1="12" x2="4.5" y2="12" /><line x1="15" y1="12" x2="19.5" y2="12" />
    <line className="north" x1="12" y1="9" x2="12" y2="4.5" />
  </svg>);
const Logo = () => (
  <span className="logo">
    <svg className="mark" width="22" height="22" viewBox="2 2 20 20" aria-hidden="true">
      <line x1="12" y1="15" x2="12" y2="19.5" /><line x1="9" y1="12" x2="4.5" y2="12" /><line x1="15" y1="12" x2="19.5" y2="12" />
      <line className="north" x1="12" y1="9" x2="12" y2="4.5" />
    </svg>
    <span className="wordmark">nordstyr</span>
  </span>
);

// Iconenbalk: welke pagina's bij welk item horen (het item kleurt mee en toont zijn submenu).
const RAIL: { id: string; label: string; home: string; icon: string; sections: string[] }[] = [
  { id: "capture", label: "Capture", home: "capture", icon: ICON.cap, sections: ["capture", "import"] },
  { id: "govern", label: "Govern", home: "govern", icon: ICON.gov, sections: ["govern", "proposals", "library"] },
  { id: "deliver", label: "Deliver", home: "deliver", icon: ICON.ask, sections: ["deliver", "connect", "ai-exposure", "deliveries"] },
];
const railOf = (section: string | undefined) =>
  section === "admin" || section === "platform" ? section : RAIL.find(r => r.sections.includes(section ?? ""))?.id ?? "home";
type Crumb = { label: string; href?: string };
const P = (label: string, href: string): Crumb => ({ label, href });
const CRUMBS: Record<string, Crumb[]> = {
  home: [P("Start", "#/home")], capture: [P("Capture", "#/capture")],
  import: [P("Capture", "#/capture"), P("Kennis vastleggen", "#/import")],
  govern: [P("Govern", "#/govern")], proposals: [P("Govern", "#/govern"), P("Voorstellen", "#/proposals")],
  library: [P("Govern", "#/govern"), P("Kennisbank", "#/library")],
  deliver: [P("Deliver", "#/deliver")], connect: [P("Deliver", "#/deliver"), P("AI koppelen", "#/connect")],
  deliveries: [P("Deliver", "#/deliver"), P("Leveringslog", "#/deliveries")],
  "ai-exposure": [P("Deliver", "#/deliver"), P("Wat AI krijgt", "#/ai-exposure")],
  admin: [P("Instellingen", "#/admin")], platform: [P("Platform", "#/platform")],
};
// Kennisbank-pagina: het pad (Afdeling > Proces > Taak) komt uit de API; elk niveau behalve de huidige pagina is een link.
function crumbsFor(section: string | undefined, trail?: { id: string; level: string; title: string }[]): Crumb[] {
  const base = CRUMBS[section ?? ""] ?? [];
  return section === "library" && trail?.length
    ? [...base, ...trail.map(t => ({ label: `${t.level}: ${t.title}`, href: `#/library/${t.id}` }))]
    : base;
}

function localStorageGet(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
function localStorageSet(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* privémodus */ } }
