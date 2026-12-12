// Connectiestore (Instellingen > Connecties): kies waarmee NordStyr koppelt, app-store-stijl.
// Claude, Copilot en Eigen agent zijn echt en verwijzen naar bestaande schermen; de rest is Fase 2
// en geeft alleen belangstelling door (UI-melding, niets wordt opgeslagen of gekoppeld).
import { useEffect, useMemo, useState } from "react";
import { PageHead, StatusPill, Tabs, type Tone } from "../components/ui";
import { useApi } from "../useApi";
import { N, useT } from "../i18n";
import { CATALOG, type Dir, type Entry, type Status } from "../connections/catalog";

type Facets = { clients: string[] };
const realMatch: Record<NonNullable<Entry["real"]>, (c: string) => boolean> = {
  claude: (c) => /claude/i.test(c), copilot: (c) => /copilot/i.test(c) && /studio/i.test(c), agent: () => false,
};
const statusLabel: Record<Status, string> = { live: N("Gekoppeld"), available: N("Beschikbaar"), soon: N("Binnenkort"), request: N("Op aanvraag") };
const statusTone: Record<Status, Tone> = { live: "ok", available: "neutral", soon: "neutral", request: "warn" };
const dirTitle: Record<Dir, string> = { capture: N("Capture: bronnen die kennis aanleveren"), deliver: N("Deliver: AI-tools die kennis afnemen") };
const realHref = (e: Entry) => e.real === "agent" ? "#/admin/agents" : "#/connect";

function Logo({ e, big }: { e: Entry; big?: boolean }) {
  return <span className={`conn-logo${big ? " big" : ""}${e.logo ? "" : " initial"}`} aria-hidden="true">
    {e.logo ? <img src={`/connections/${e.logo}.svg`} alt="" loading="lazy" /> : e.name[0]}</span>;
}

export function Connections() {
  const t = useT();
  const facets = useApi<Facets>("/v1/deliveries/facets");
  const used = facets.data?.clients ?? [];
  const [dir, setDir] = useState<"all" | Dir>("all");
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Entry | null>(null);
  const [asked, setAsked] = useState<Set<string>>(new Set());
  const status = (e: Entry): Status => e.real && e.real !== "agent" ? (used.some(realMatch[e.real]) ? "live" : "available") : e.status;
  const inDir = CATALOG.filter((e) => dir === "all" || e.dir === dir);
  const types = useMemo(() => [...new Set(inDir.map((e) => e.type))], [dir]); // eslint-disable-line react-hooks/exhaustive-deps
  const needle = q.trim().toLowerCase();
  const list = inDir.filter((e) => (!type || e.type === type) && (!needle || `${e.name} ${t(e.type)} ${t(e.desc)}`.toLowerCase().includes(needle)));
  useEffect(() => { if (type && !types.includes(type)) setType(""); }, [types, type]);
  useEffect(() => {
    if (!sel) return;
    const k = (ev: KeyboardEvent) => { if (ev.key === "Escape") setSel(null); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [sel]);

  return (
    <div className="stack">
      <PageHead title={t("Connecties")} count={CATALOG.length}
        text={t("Kies waarmee NordStyr koppelt. Capture: bronnen die kennis aanleveren. Deliver: AI-tools die goedgekeurde kennis ophalen via MCP.")} />
      <div className="conn-bar">
        <input type="search" className="input conn-search" placeholder={t("Zoek een tool, bijv. SharePoint of Copilot")} aria-label={t("Zoeken")} value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input conn-type" aria-label={t("Type")} value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">{t("Alle typen")}</option>
          {types.map((x) => <option key={x} value={x}>{t(x)}</option>)}
        </select>
        <Tabs label="Richting" active={dir} onSelect={(k) => setDir(k as "all" | Dir)}
          tabs={[{ key: "all", label: t("Alle") }, { key: "capture", label: "Capture" }, { key: "deliver", label: "Deliver" }]} />
      </div>
      {(["capture", "deliver"] as Dir[]).map((d) => {
        const l = list.filter((e) => e.dir === d);
        if (!l.length) return null;
        return (
          <section key={d} className="conn-sec">
            <h2>{t(dirTitle[d])} <span className="muted">{l.length}</span></h2>
            <div className="conn-grid">
              {l.map((e) => {
                const s = status(e);
                return (
                  <button key={e.name} type="button" className="card conn-card" onClick={() => setSel(e)}>
                    <span className="conn-top"><Logo e={e} /><span><strong>{e.name}</strong><span className="muted conn-type-l">{t(e.type)}</span></span></span>
                    <span className="muted conn-desc">{t(e.desc)}</span>
                    <span className="conn-foot"><span className="muted">{d === "capture" ? t("← Lezen uit bron") : t("→ Leveren aan AI")}</span>
                      <StatusPill tone={statusTone[s]}>{t(statusLabel[s])}</StatusPill></span>
                  </button>);
              })}
            </div>
          </section>);
      })}
      {!list.length && <p className="muted">{t("Niets gevonden. Mis je een tool? Vraag hem aan bij NordStyr.")}</p>}
      {sel && (() => {
        const s = status(sel), done = asked.has(sel.name);
        return (
          <div className="modal-back" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) setSel(null); }}>
            <div className="modal conn-modal" role="dialog" aria-modal="true" aria-label={sel.name}>
              <div className="conn-top"><Logo e={sel} big />
                <div><h2>{sel.name}</h2><StatusPill tone={statusTone[s]}>{t(statusLabel[s])}</StatusPill> <span className="pill tone-neutral">{sel.dir === "capture" ? "Capture" : "Deliver"}</span> <span className="pill tone-neutral">{t(sel.type)}</span></div></div>
              <p>{t(sel.desc)}</p>
              {sel.real && <p className="conn-real">{t("Deze koppeling bestaat al in NordStyr. De store verwijst ernaar en dupliceert niets.")}</p>}
              <dl className="conn-kv">
                <dt>{t("Richting")}</dt><dd>{sel.dir === "capture" ? t("Lezen: bron → NordStyr (als voorstel of verwijzing)") : t("Leveren: NordStyr → AI-tool (via MCP)")}</dd>
                <dt>{t("Data")}</dt><dd>{t(sel.data)}</dd>
                <dt>{t("Wie beheert")}</dt><dd>{t(sel.owner)}</dd>
                <dt>{t("Controle")}</dt><dd>{sel.dir === "capture" ? t("Alles komt binnen als voorstel. Een eigenaar keurt goed.") : t("AI ziet alleen gepubliceerde kennis die de gebruiker mag zien. Elke levering staat in de Leveringslog.")}</dd>
              </dl>
              {!sel.real && <><strong>{t("Zo werkt koppelen straks")}</strong>
                <ol className="steps"><li>{t("Beheerder kiest de tool en logt in via de bron.")}</li><li>{t("Kies welke sites, mappen of kanalen meedoen.")}</li><li>{t("Kies een eigenaar die voorstellen beoordeelt.")}</li></ol></>}
              <div className="modal-actions">
                {sel.real
                  ? <a className="btn btn-primary" href={realHref(sel)} onClick={() => setSel(null)}>{sel.real === "agent" ? t("Beheer AI-agents") : t("Beheer in AI koppelen")} →</a>
                  : done ? <span className="muted" role="status">{t("Belangstelling genoteerd.")}</span>
                    : <button type="button" className="btn btn-primary" onClick={() => setAsked(new Set(asked).add(sel.name))}>{t("Belangstelling doorgeven")}</button>}
                <button type="button" className="btn btn-secondary" onClick={() => setSel(null)}>{t("Sluiten")}</button>
              </div>
            </div>
          </div>);
      })()}
    </div>);
}
