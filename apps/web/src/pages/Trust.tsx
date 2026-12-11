// Trust center: openbare pagina (/trust, zonder inloggen) voor inkoop, IT en compliance.
// Inhoud staat bewust op één plek in dit bestand. [invullen] = nog aan te vullen door NordStyr (Guus).
const sections: { title: string; items: [string, string][] }[] = [
  { title: "Hosting en subverwerkers", items: [
    ["Database, login, opslag en API", "Supabase, regio EU (Frankfurt, Duitsland). Alle klantdata, inclusief geüploade originelen, staat hier."],
    ["Webapplicatie", "Cloudflare (alleen de statische webapp; geen klantdata in opslag)."],
    ["Inloggen", "Via de identiteitsdienst van de klant zelf, zoals Microsoft Entra ID. Nordstyr slaat geen wachtwoorden op."],
    ["Taalmodel voor documentimport", "Kiest de klant zelf onder Instellingen, bijvoorbeeld Mistral (EU). Alleen het geüploade document gaat naar het model, nooit de database."],
    ["Definitieve hosting", "De huidige hosting is een tussenoplossing; de definitieve (Europese) host volgt na de pilots. [invullen]"],
    ["Verwerkersovereenkomst (DPA)", "[invullen]"],
  ] },
  { title: "Beveiliging en rechtenmodel", items: [
    ["Scheiding tussen klanten", "Elke rij data hoort bij één organisatie en wordt in de database afgeschermd met row-level security. Verwijzingen tussen organisaties zijn technisch onmogelijk."],
    ["Rechten", "Eigen rollen per afdeling en niveau. Wat iemand niet mag zien, bestaat voor die persoon niet. Een beheerder is niet automatisch lezer."],
    ["Audit trail", "Elke wijziging wordt automatisch vastgelegd en kan niet worden aangepast of gewist. Beheerders kunnen de log inzien en exporteren."],
    ["Versleuteling", "Verbindingen via TLS; opslag versleuteld door de hostingpartij. [invullen: details en certificeringen]"],
    ["Toegang door team Nordstyr", "Alleen voor aansluiten, modules en support, via een aparte platformrol die geen inhoud leest. [invullen: supportprocedure]"],
    ["Incidenten en meldplicht", "[invullen]"],
  ] },
  { title: "AI- en databeleid", items: [
    ["Goedgekeurde kennis", "AI-toepassingen krijgen via MCP alleen gepubliceerde, goedgekeurde inhoud, en alleen wat de gebruiker zelf mag zien."],
    ["Geen automatisch publiceren", "Een AI kan hooguit een voorstel doen. De eigenaar van de pagina beslist."],
    ["Geen training op klantdata", "[invullen: bevestiging per modelaanbieder]"],
    ["Bewaartermijnen en verwijderen", "Een klant kan al zijn data laten exporteren en verwijderen. [invullen: termijnen]"],
    ["EU AI Act", "[invullen]"],
  ] },
];

export function Trust() {
  return (
    <main className="main read">
      <a className="wordmark" href="/">nordstyr</a>
      <div className="head"><h1>Trust center</h1></div>
      <p className="muted">Hoe Nordstyr omgaat met de kennis van jouw organisatie. Vragen: [invullen: contactadres].</p>
      {sections.map((s) => (
        <section key={s.title} className="card stack">
          <h2>{s.title}</h2>
          <table><tbody>{s.items.map(([k, v]) => <tr key={k}><td style={{ width: "30%" }}><strong>{k}</strong></td><td>{v}</td></tr>)}</tbody></table>
        </section>))}
    </main>
  );
}
