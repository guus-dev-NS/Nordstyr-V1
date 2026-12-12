// Catalogus van de connectie-store (Instellingen > Connecties). Eén bestand, makkelijk uit te breiden:
// voeg een regel toe aan CATALOG en zet eventueel een logo in public/connections/<logo>.svg
// (zonder logo krijgt de tegel een initiaal). Teksten staan per type, met uitzonderingen per tegel.
import { N } from "../i18n";

export type Dir = "capture" | "deliver";
/** live = bestaat echt (Deliver > AI koppelen / AI-agents); beschikbaar/binnenkort/aanvraag = Fase 2. */
export type Status = "live" | "available" | "soon" | "request";
export type Entry = { name: string; dir: Dir; type: string; status: Status; logo?: string; desc: string; data: string; owner: string; real?: "claude" | "copilot" | "agent" };

type Row = [name: string, dir: Dir, type: string, status: string, logo?: string];
const ROWS: Row[] = [
  ["SharePoint", "capture", "Documenten", "Binnenkort"],
  ["OneDrive", "capture", "Documenten", "Binnenkort", "onedrive"],
  ["Google Drive", "capture", "Documenten", "Binnenkort", "google-drive"],
  ["Dropbox", "capture", "Documenten", "Op aanvraag", "dropbox"],
  ["Box", "capture", "Documenten", "Op aanvraag", "box"],
  ["Confluence", "capture", "Wiki", "Op aanvraag", "confluence"],
  ["Notion", "capture", "Wiki", "Op aanvraag", "notion"],
  ["Microsoft Teams", "capture", "Communicatie", "Binnenkort", "microsoft-teams"],
  ["Slack", "capture", "Communicatie", "Op aanvraag", "slack"],
  ["Zoom", "capture", "Communicatie", "Op aanvraag", "zoom"],
  ["Akeneo PIM", "capture", "Productdata & merk", "Op aanvraag"],
  ["Pimcore", "capture", "Productdata & merk", "Op aanvraag", "pimcore"],
  ["Salsify", "capture", "Productdata & merk", "Op aanvraag"],
  ["Bynder (DAM)", "capture", "Productdata & merk", "Op aanvraag"],
  ["Cloudinary (DAM)", "capture", "Productdata & merk", "Op aanvraag", "cloudinary"],
  ["Contentful", "capture", "Productdata & merk", "Op aanvraag", "contentful"],
  ["WordPress", "capture", "Productdata & merk", "Op aanvraag", "wordpress"],
  ["Personio", "capture", "HR", "Binnenkort", "personio"],
  ["Workday", "capture", "HR", "Op aanvraag"],
  ["SAP SuccessFactors", "capture", "HR", "Op aanvraag", "sap-successfactors"],
  ["BambooHR", "capture", "HR", "Op aanvraag"],
  ["SAP", "capture", "ERP & CRM", "Op aanvraag", "sap"],
  ["Microsoft Dynamics 365", "capture", "ERP & CRM", "Op aanvraag"],
  ["Oracle NetSuite", "capture", "ERP & CRM", "Op aanvraag", "oracle-netsuite"],
  ["Odoo", "capture", "ERP & CRM", "Op aanvraag"],
  ["Exact", "capture", "ERP & CRM", "Op aanvraag"],
  ["Salesforce", "capture", "ERP & CRM", "Op aanvraag", "salesforce"],
  ["HubSpot", "capture", "ERP & CRM", "Op aanvraag", "hubspot"],
  ["Zendesk", "capture", "Support & projecten", "Op aanvraag", "zendesk"],
  ["ServiceNow", "capture", "Support & projecten", "Op aanvraag"],
  ["Jira", "capture", "Support & projecten", "Op aanvraag", "jira"],
  ["Asana", "capture", "Support & projecten", "Op aanvraag", "asana"],
  ["monday.com", "capture", "Support & projecten", "Op aanvraag", "monday-com"],
  ["ClickUp", "capture", "Support & projecten", "Op aanvraag", "clickup"],
  ["Snowflake", "capture", "Data", "Op aanvraag", "snowflake"],
  ["Databricks", "capture", "Data", "Op aanvraag", "databricks"],
  ["Airtable", "capture", "Data", "Op aanvraag", "airtable"],
  ["GitHub", "capture", "Code & design", "Op aanvraag", "github"],
  ["Figma", "capture", "Code & design", "Op aanvraag", "figma"],
  ["Miro", "capture", "Code & design", "Op aanvraag", "miro"],
  ["Claude", "deliver", "AI-assistent", "Gekoppeld", "claude"],
  ["Microsoft Copilot", "deliver", "AI-assistent", "Beschikbaar"],
  ["ChatGPT", "deliver", "AI-assistent", "Binnenkort", "chatgpt"],
  ["Gemini", "deliver", "AI-assistent", "Op aanvraag", "gemini"],
  ["Mistral Le Chat", "deliver", "AI-assistent", "Op aanvraag", "mistral-le-chat"],
  ["Perplexity", "deliver", "AI-assistent", "Op aanvraag", "perplexity"],
  ["GitHub Copilot", "deliver", "Ontwikkeltool", "Op aanvraag", "github-copilot"],
  ["Cursor", "deliver", "Ontwikkeltool", "Op aanvraag", "cursor"],
  ["Zapier", "deliver", "Automatisering", "Op aanvraag", "zapier"],
  ["n8n", "deliver", "Automatisering", "Op aanvraag", "n8n"],
  ["Eigen agent (MCP)", "deliver", "Agent / MCP", "Beschikbaar"],
];

const DESC: Record<string, string> = {
  "Documenten": N("Documenten uit gekozen mappen of sites komen binnen als voorstel (Proces > Taak > Stap)."),
  "Wiki": N("Procedures en werkinstructies uit gekozen spaces worden voorgesteld als Proces, Taak, Stap."),
  "Communicatie": N("Besluiten en afspraken uit gekozen kanalen worden gesignaleerd en voorgesteld aan de eigenaar."),
  "Productdata & merk": N("NordStyr verwijst naar producten, logo's of merkregels als richtlijn of bron. Nooit gekopieerd, alleen gerefereerd."),
  "HR": N("Verwijst naar HR-beleid en functie-informatie als richtlijn voor alle processen."),
  "ERP & CRM": N("Stamgegevens en procesdata worden als bron bij processen gerefereerd."),
  "Support & projecten": N("Werkwijzen, tickets en projectafspraken signaleren wijzigingen die een proces raken."),
  "Data": N("Definities en tabellen worden als bron gerefereerd, zodat AI de juiste cijfers gebruikt."),
  "Code & design": N("Documentatie en ontwerpen worden als bron gerefereerd of voorgesteld."),
  "AI-assistent": N("Haalt goedgekeurde kennis op via MCP en OAuth."),
  "Ontwikkeltool": N("Gebruikt NordStyr-kennis als context bij het bouwen, via MCP."),
  "Automatisering": N("Laat workflows NordStyr-kennis ophalen via MCP of API."),
  "Agent / MCP": N("Een eigen agent of tool die MCP spreekt. Krijgt een eigen identiteit en rol."),
};
const DATA: Record<string, string> = {
  "Documenten": N("Gekozen mappen of sites. Alleen lezen; rechten van de bron blijven leidend."),
  "Wiki": N("Gekozen spaces of pagina's. Alleen lezen."),
  "Communicatie": N("Gekozen kanalen. Alleen lezen, nooit publiceren."),
  "Productdata & merk": N("Metadata, regels en links. Alleen lezen."),
  "HR": N("Beleid en rollen, geen persoonsgegevens. Alleen lezen."),
  "ERP & CRM": N("Gekozen entiteiten. Alleen lezen."),
  "Support & projecten": N("Gekozen projecten of wachtrijen. Alleen lezen."),
  "Data": N("Gekozen tabellen of views. Alleen lezen."),
  "Code & design": N("Gekozen repo's of bestanden. Alleen lezen."),
  "AI-assistent": N("get_context, get_guardrails, lezen en voorstellen. Publiceert nooit."),
  "Ontwikkeltool": N("Zelfde als AI-assistent. Alleen wat de rol mag zien."),
  "Automatisering": N("Alleen wat de rol van de koppeling mag zien."),
  "Agent / MCP": N("Alleen wat de rol mag zien. Bepaal dit onder Wat AI krijgt."),
};
const REAL: Record<string, { real: NonNullable<Entry["real"]>; desc?: string }> = {
  "Claude": { real: "claude", desc: N("Claude haalt goedgekeurde kennis op via MCP en OAuth.") },
  "Microsoft Copilot": { real: "copilot", desc: N("Via Copilot Studio als MCP-tool met OAuth. De stappen staan klaar.") },
  "Eigen agent (MCP)": { real: "agent" },
};
const STATUS: Record<string, Status> = { Gekoppeld: "live", Beschikbaar: "available", Binnenkort: "soon", "Op aanvraag": "request" };

export const CATALOG: Entry[] = ROWS.map(([name, dir, type, status, logo]) => {
  const r = REAL[name];
  return { name, dir, type, status: STATUS[status], logo, desc: r?.desc ?? DESC[type], data: DATA[type], owner: dir === "capture" ? N("Beheerder + bron-eigenaar") : name.startsWith("Eigen agent") ? N("Beheerder (AI-agents)") : N("Beheerder (Deliver > AI koppelen)"), real: r?.real };
});
