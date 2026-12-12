// AI koppelen: de MCP-URL en per toepassing de stappen. Inloggen gaat via de eigen Microsoft-login (OAuth);
// de toepassing ziet daarna alleen goedgekeurde pagina's die deze gebruiker zelf mag zien.
import { useState, type ReactNode } from "react";
import { apiBase } from "../api";
import { ErrorNote, PageHead, StatusPill } from "../components/ui";
import { useApi } from "../useApi";
import { N, useT } from "../i18n";

const mcpUrl = `${apiBase}/mcp`;
type Facets = { clients: string[] };
type App = { key: string; name: string; sub: string; match: (c: string) => boolean; steps: (t: (s: string) => string) => ReactNode; note?: string };

const vscode = JSON.stringify({ servers: { nordstyr: { type: "http", url: mcpUrl } } }, null, 2);
const apps: App[] = [
  { key: "claude", name: "Claude", sub: N("Web en desktop"), match: (c) => /claude/i.test(c),
    note: N("Bij Claude Team of Enterprise voegt een eigenaar de connector toe voor de organisatie."),
    steps: (t) => <ol className="steps">
      <li>{t("Open Claude, ga naar Instellingen en dan Connectors.")}</li>
      <li>{t("Kies \"Aangepaste connector toevoegen\", naam Nordstyr, en plak de koppel-URL.")}</li>
      <li>{t("Klik op Verbinden, log in met Microsoft en kies Toestaan.")}</li>
      <li>{t("Vraag in een chat bijvoorbeeld: \"Hoe werkt onze onboarding? Gebruik Nordstyr.\"")}</li>
    </ol> },
  { key: "copilot", name: "GitHub Copilot", sub: "VS Code", match: (c) => /copilot/i.test(c) && !/studio/i.test(c) || /vs ?code|visual studio/i.test(c),
    steps: (t) => <>
      <ol className="steps"><li>{t("Kies in VS Code \"MCP: Add Server\", dan HTTP, en plak de koppel-URL. Of zet dit in")} <code className="mono">{".vscode/mcp.json"}</code>:</li></ol>
      <pre className="mono codeblock">{vscode}</pre>
      <ol className="steps" start={2}>
        <li>{t("Start de server; VS Code opent het inloggen met Microsoft. Kies Toestaan.")}</li>
        <li>{t("Gebruik Copilot Chat in agentmodus; de Nordstyr-tools staan in de lijst.")}</li>
      </ol></> },
  { key: "studio", name: "Microsoft Copilot Studio", sub: N("Eigen agents"), match: (c) => /studio/i.test(c),
    note: N("Deze koppeling is nieuw en wordt nog getest. Loop je ergens vast, laat het ons dan weten."),
    steps: (t) => <ol className="steps">
      <li>{t("Open je agent in Copilot Studio, ga naar Tools, kies \"Add a tool\", \"New tool\" en dan \"Model Context Protocol\".")}</li>
      <li>{t("Naam Nordstyr, beschrijving \"Goedgekeurde bedrijfskennis: processen, beleid en guardrails\", en plak de koppel-URL.")}</li>
      <li>{t("Authenticatie: OAuth 2.0, type \"Dynamic discovery\". Kies Create en daarna Next.")}</li>
      <li>{t("Maak een verbinding, log in met Microsoft, kies Toestaan en dan \"Add to agent\".")}</li>
    </ol> },
];

export function Connect() {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const facets = useApi<Facets>("/v1/deliveries/facets");
  const used = facets.data?.clients ?? [];
  const copy = async () => { try { await navigator.clipboard.writeText(mcpUrl); setCopied(true); } catch { /* geen klembord */ } };
  return (
    <div className="stack">
      <PageHead title={t("AI koppelen")} text={t("Log in met je Microsoft-account; de AI krijgt alleen leestoegang tot goedgekeurde pagina's die jij mag zien.")}
        actions={<a className="btn btn-secondary" href="#/deliveries">{t("Leveringslog")}</a>} />
      <div className="url-bar">
        <span className="muted">{t("Koppel-URL")}</span>
        <code className="mono">{mcpUrl}</code>
        <button className="btn btn-sm btn-secondary" onClick={copy}>{copied ? t("Gekopieerd") : t("Kopiëren")}</button>
      </div>
      <ErrorNote error={facets.error} />
      <div className="app-tiles">
        {apps.map((a) => {
          const on = used.some(a.match);
          return (
            <section className="card app-tile" key={a.key}>
              <div className="app-tile-head">
                <div><h2>{a.name}</h2><p className="muted">{t(a.sub)}</p></div>
                <StatusPill tone={on ? "ok" : "neutral"}>{on ? t("Gekoppeld") : t("Nog niet gebruikt")}</StatusPill>
              </div>
              <details className="app-steps">
                <summary>{t("Zo koppel je {name}", { name: a.name })}</summary>
                {a.steps(t)}
                {a.note && <p className="muted">{t(a.note)}</p>}
              </details>
            </section>);
        })}
      </div>
      <p className="muted">{t("Andere toepassingen die MCP met OAuth ondersteunen werken met dezelfde URL. Gekoppeld betekent dat er al een levering aan is gedaan.")}</p>
    </div>);
}
