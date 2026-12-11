// AI koppelen: de MCP-URL en per toepassing de stappen. Inloggen gaat via de eigen Microsoft-login (OAuth);
// de toepassing ziet daarna alleen goedgekeurde pagina's die deze gebruiker zelf mag zien.
import { useState, type ReactNode } from "react";
import { apiBase } from "../api";
import { ErrorNote, PageHead, StatusPill } from "../components/ui";
import { useApi } from "../useApi";

const mcpUrl = `${apiBase}/mcp`;
type Facets = { clients: string[] };
type App = { key: string; name: string; sub: string; match: (c: string) => boolean; steps: ReactNode; note?: string };

const vscode = JSON.stringify({ servers: { nordstyr: { type: "http", url: mcpUrl } } }, null, 2);
const apps: App[] = [
  { key: "claude", name: "Claude", sub: "Web en desktop", match: (c) => /claude/i.test(c),
    note: "Bij Claude Team of Enterprise voegt een eigenaar de connector toe voor de organisatie.",
    steps: <ol className="steps">
      <li>Open Claude, ga naar Instellingen en dan Connectors.</li>
      <li>Kies "Aangepaste connector toevoegen", naam <b>Nordstyr</b>, en plak de koppel-URL.</li>
      <li>Klik op Verbinden, log in met Microsoft en kies Toestaan.</li>
      <li>Vraag in een chat bijvoorbeeld: "Hoe werkt onze onboarding? Gebruik Nordstyr."</li>
    </ol> },
  { key: "copilot", name: "GitHub Copilot", sub: "VS Code", match: (c) => /copilot/i.test(c) && !/studio/i.test(c) || /vs ?code|visual studio/i.test(c),
    steps: <>
      <ol className="steps"><li>Kies in VS Code "MCP: Add Server", dan HTTP, en plak de koppel-URL. Of zet dit in <code className="mono">.vscode/mcp.json</code>:</li></ol>
      <pre className="mono codeblock">{vscode}</pre>
      <ol className="steps" start={2}>
        <li>Start de server; VS Code opent het inloggen met Microsoft. Kies Toestaan.</li>
        <li>Gebruik Copilot Chat in agentmodus; de Nordstyr-tools staan in de lijst.</li>
      </ol></> },
  { key: "studio", name: "Microsoft Copilot Studio", sub: "Eigen agents", match: (c) => /studio/i.test(c),
    note: "Deze koppeling is nieuw en wordt nog getest. Loop je ergens vast, laat het ons dan weten.",
    steps: <ol className="steps">
      <li>Open je agent in Copilot Studio, ga naar Tools, kies "Add a tool", "New tool" en dan "Model Context Protocol".</li>
      <li>Naam <b>Nordstyr</b>, beschrijving "Goedgekeurde bedrijfskennis: processen, beleid en guardrails", en plak de koppel-URL.</li>
      <li>Authenticatie: OAuth 2.0, type "Dynamic discovery". Kies Create en daarna Next.</li>
      <li>Maak een verbinding, log in met Microsoft, kies Toestaan en dan "Add to agent".</li>
    </ol> },
];

export function Connect() {
  const [copied, setCopied] = useState(false);
  const facets = useApi<Facets>("/v1/deliveries/facets");
  const used = facets.data?.clients ?? [];
  const copy = async () => { try { await navigator.clipboard.writeText(mcpUrl); setCopied(true); } catch { /* geen klembord */ } };
  return (
    <div className="stack">
      <PageHead title="AI koppelen" text="Log in met je Microsoft-account; de AI krijgt alleen leestoegang tot goedgekeurde pagina's die jij mag zien."
        actions={<a className="btn btn-secondary" href="#/deliveries">Leveringslog</a>} />
      <div className="url-bar">
        <span className="muted">Koppel-URL</span>
        <code className="mono">{mcpUrl}</code>
        <button className="btn btn-sm btn-secondary" onClick={copy}>{copied ? "Gekopieerd" : "Kopiëren"}</button>
      </div>
      <ErrorNote error={facets.error} />
      <div className="app-tiles">
        {apps.map((a) => {
          const on = used.some(a.match);
          return (
            <section className="card app-tile" key={a.key}>
              <div className="app-tile-head">
                <div><h2>{a.name}</h2><p className="muted">{a.sub}</p></div>
                <StatusPill tone={on ? "ok" : "neutral"}>{on ? "Gekoppeld" : "Nog niet gebruikt"}</StatusPill>
              </div>
              <details className="app-steps">
                <summary>Zo koppel je {a.name}</summary>
                {a.steps}
                {a.note && <p className="muted">{a.note}</p>}
              </details>
            </section>);
        })}
      </div>
      <p className="muted">Andere toepassingen die MCP met OAuth ondersteunen werken met dezelfde URL. Gekoppeld betekent dat er al een levering aan is gedaan.</p>
    </div>);
}
