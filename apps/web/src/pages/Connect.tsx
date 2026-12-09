// AI koppelen: de MCP-URL en per toepassing de stappen. Inloggen gaat via de eigen Microsoft-login (OAuth);
// de toepassing ziet daarna alleen goedgekeurde pagina's die deze gebruiker zelf mag zien.
import { useState } from "react";
import { apiBase } from "../api";
import { Card } from "../components/ui";

const mcpUrl = `${apiBase}/mcp`;

export function Connect() {
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(mcpUrl); setCopied(true); } catch { /* geen klembord */ } };
  const vscode = JSON.stringify({ servers: { nordstyr: { type: "http", url: mcpUrl } } }, null, 2);
  return (
    <>
      <div className="head"><h1>AI koppelen</h1></div>
      <Card title="Koppel-URL">
        <div className="row"><code className="mono">{mcpUrl}</code>
          <button className="btn btn-sm btn-quiet" onClick={copy}>{copied ? "Gekopieerd" : "Kopiëren"}</button></div>
        <p className="muted">De AI-toepassing logt in met jouw Microsoft-account en krijgt alleen leestoegang tot goedgekeurde pagina's die jij mag zien.</p>
      </Card>
      <div className="grid2">
        <Card title="Claude">
          <ol className="steps">
            <li>Open Claude (web of desktop), ga naar Instellingen en dan Connectors.</li>
            <li>Kies "Aangepaste connector toevoegen", naam <b>NordStyr</b>, en plak de koppel-URL.</li>
            <li>Klik op Verbinden, log in met Microsoft en kies Toestaan.</li>
            <li>Vraag in een chat bijvoorbeeld: "Zoek in NordStyr hoe onze onboarding werkt."</li>
          </ol>
          <p className="muted">Bij Claude Team of Enterprise voegt een eigenaar de connector toe voor de organisatie.</p>
        </Card>
        <Card title="GitHub Copilot (VS Code)">
          <ol className="steps">
            <li>Kies in VS Code "MCP: Add Server", dan HTTP, en plak de koppel-URL. Of zet dit in <code className="mono">.vscode/mcp.json</code>:</li>
          </ol>
          <pre className="mono codeblock">{vscode}</pre>
          <ol className="steps" start={2}>
            <li>Start de server; VS Code opent het inloggen met Microsoft. Kies Toestaan.</li>
            <li>Gebruik Copilot Chat in agentmodus; de NordStyr-tools staan in de lijst.</li>
          </ol>
        </Card>
      </div>
      <p className="muted">Andere toepassingen die MCP met OAuth ondersteunen (zoals Copilot Studio) werken met dezelfde URL. Die zijn nog niet door ons getest.</p>
    </>
  );
}
