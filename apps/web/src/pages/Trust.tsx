import { N, useT } from "../i18n";
// Trust center: openbare pagina (/trust, zonder inloggen) voor inkoop, IT en compliance.
// Inhoud staat bewust op één plek in dit bestand. [invullen] = nog aan te vullen door NordStyr (Guus).
const sections: { title: string; items: [string, string][] }[] = [
  { title: N("Hosting en subverwerkers"), items: [
    [N("Database, login, opslag en API"), N("Supabase, regio EU (Frankfurt, Duitsland). Alle klantdata, inclusief geüploade originelen, staat hier.")],
    [N("Webapplicatie"), N("Cloudflare (alleen de statische webapp; geen klantdata in opslag).")],
    [N("Inloggen"), N("Via de identiteitsdienst van de klant zelf, zoals Microsoft Entra ID. Nordstyr slaat geen wachtwoorden op.")],
    [N("Taalmodel voor documentimport"), N("Kiest de klant zelf onder Instellingen, bijvoorbeeld Mistral (EU). Alleen het geüploade document gaat naar het model, nooit de database.")],
    [N("Definitieve hosting"), N("De huidige hosting is een tussenoplossing; de definitieve (Europese) host volgt na de pilots. [invullen]")],
    [N("Verwerkersovereenkomst (DPA)"), N("[invullen]")],
  ] },
  { title: N("Beveiliging en rechtenmodel"), items: [
    [N("Scheiding tussen klanten"), N("Elke rij data hoort bij één organisatie en wordt in de database afgeschermd met row-level security. Verwijzingen tussen organisaties zijn technisch onmogelijk.")],
    [N("Rechten"), N("Eigen rollen per afdeling en niveau. Wat iemand niet mag zien, bestaat voor die persoon niet. Een beheerder is niet automatisch lezer.")],
    [N("Audit trail"), N("Elke wijziging wordt automatisch vastgelegd en kan niet worden aangepast of gewist. Beheerders kunnen de log inzien en exporteren.")],
    [N("Versleuteling"), N("Verbindingen via TLS; opslag versleuteld door de hostingpartij. [invullen: details en certificeringen]")],
    [N("Toegang door team Nordstyr"), N("Alleen voor aansluiten, modules en support, via een aparte platformrol die geen inhoud leest. [invullen: supportprocedure]")],
    [N("Incidenten en meldplicht"), N("[invullen]")],
  ] },
  { title: N("AI- en databeleid"), items: [
    [N("Goedgekeurde kennis"), N("AI-toepassingen krijgen via MCP alleen gepubliceerde, goedgekeurde inhoud, en alleen wat de gebruiker zelf mag zien.")],
    [N("Geen automatisch publiceren"), N("Een AI kan hooguit een voorstel doen. De eigenaar van de pagina beslist.")],
    [N("Geen training op klantdata"), N("[invullen: bevestiging per modelaanbieder]")],
    [N("Bewaartermijnen en verwijderen"), N("Een klant kan al zijn data laten exporteren en verwijderen. [invullen: termijnen]")],
    [N("EU AI Act"), N("[invullen]")],
  ] },
];

export function Trust() {
  const t = useT();
  return (
    <main className="main read">
      <a className="wordmark" href="/">nordstyr</a>
      <div className="head"><h1>{t("Trust center")}</h1></div>
      <p className="muted">{t("Hoe Nordstyr omgaat met de kennis van jouw organisatie. Vragen: [invullen: contactadres].")}</p>
      {sections.map((s) => (
        <section key={s.title} className="card stack">
          <h2>{t(s.title)}</h2>
          <table><tbody>{s.items.map(([k, v]) => <tr key={k}><td style={{ width: "30%" }}><strong>{t(k)}</strong></td><td>{t(v)}</td></tr>)}</tbody></table>
        </section>))}
    </main>
  );
}
