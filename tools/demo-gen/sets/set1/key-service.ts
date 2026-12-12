import { key } from "./dsl.ts";
const O = "p.hoofdservice";
export const service = [
  key("svc", "Storingsmelding afhandelen", "Hoe een storing bij een klant binnenkomt, wordt beoordeeld en verholpen. Doel: de klant binnen de contracttijd geholpen en de installatie weer veilig in bedrijf.", [
    ["Melding opnemen@", "Klantnaam en installatienummer vragen | Storing en foutcode vastleggen | Melding registreren in het ticketsysteem"],
    ["Urgentie bepalen@", "Controleren of er gevaar is voor mensen of installatie | Contractniveau en responstijd opzoeken | Prioriteit P1 tot en met P4 toekennen"],
    ["?Reguliere melding?", "Prioriteit toetsen aan de P1-criteria | Bij twijfel overleggen met de dienstdoende coördinator"],
    ["~Direct opschalen", "Dienstdoende monteur bellen | Hoofd Service informeren | Klant binnen 15 minuten terugbellen"],
    ["Monteur inplannen@", "Beschikbare monteurs en onderdelen controleren | Afspraak met de klant bevestigen | Werkorder aanmaken en versturen"],
    ["Storing verhelpen@", "Installatie veilig stellen | Oorzaak vaststellen | Reparatie uitvoeren en testen | Werkbon invullen"],
    ["Melding afsluiten@", "Klant laten tekenen voor akkoord | Onderdelen en uren verwerken | Melding sluiten en klant informeren"],
    ["Terugkerende storing signaleren", "Historie van de installatie bekijken | Bij drie meldingen in een maand een oorzaakanalyse starten"],
  ], O),
  key("svc", "Planmatig onderhoud uitvoeren", "Het jaarlijkse of halfjaarlijkse onderhoud volgens het serviceplan van de klant, inclusief rapportage.", [
    ["Onderhoudsronde voorbereiden@", "Installaties van de week uit het serviceplan halen | Onderdelen en gereedschap klaarzetten | Afspraken met klanten bevestigen"],
    ["Installatie inspecteren@", "Visuele controle uitvoeren | Meetwaarden noteren | Veiligheidsvoorzieningen testen"],
    ["?Alles binnen de norm?", "Meetwaarden vergelijken met de fabrieksnorm | Afwijkingen markeren"],
    ["~Herstel of advies opstellen@", "Afwijking omschrijven met foto | Reparatie direct uitvoeren of offerte aanvragen"],
    ["Onderhoud afronden@", "Onderhoudsrapport invullen | Klant laten tekenen | Volgende afspraak plannen"],
    ["Rapport terugkoppelen", "Rapport naar de klant sturen | Afwijkingen doorzetten naar verkoop voor een offerte"],
  ], O),
  key("svc", "Klacht van een klant afhandelen", "Klachten worden binnen twee werkdagen bevestigd en binnen tien werkdagen opgelost of beargumenteerd afgewezen.", [
    ["Klacht registreren@", "Klacht letterlijk vastleggen | Klant en betreffende werkorder koppelen | Ontvangstbevestiging versturen"],
    ["Klacht onderzoeken@", "Monteur en planner horen | Werkbon en foto's bekijken | Oorzaak en verantwoordelijkheid bepalen"],
    ["?Klacht gegrond?", "Bevindingen vergelijken met de afspraken in het contract"],
    ["~Afwijzing onderbouwen", "Redenen schriftelijk uitleggen | Alternatief aanbieden | Klant bellen voor toelichting"],
    ["Oplossing voorstellen", "Herstel of tegemoetkoming kiezen | Kosten afstemmen met Hoofd Service | Voorstel aan de klant doen"],
    ["Klacht afsluiten@", "Akkoord van de klant vastleggen | Klacht sluiten | Lessen delen in het teamoverleg"],
  ], O),
  key("svc", "Spoedreparatie buiten kantooruren", "Afspraken voor de storingsdienst in avonden, nachten en weekenden.", [
    ["Melding aannemen", "Storingsdienstnummer opnemen | Veiligheidssituatie navragen | Melding vastleggen"],
    ["Dienstdoende monteur oproepen", "Monteur bellen en bevestiging ontvangen | Bij geen reactie binnen tien minuten de reserve bellen"],
    ["Ter plaatse veilig stellen@", "Installatie uitschakelen indien nodig | Klant informeren over de situatie | Tijdelijke oplossing plaatsen"],
    ["?Is er een onderdeel nodig?", "Onderdeel in het bestelwagenmagazijn controleren"],
    ["~Onderdeel spoedbestellen@", "Leverancier bellen | Levering afspreken | Klant over de vervolgafspraak informeren"],
    ["Dienst afsluiten@", "Uren en toeslagen invoeren | Overdracht naar de dagdienst schrijven"],
  ], O),
  key("svc", "Garantieclaim bij leverancier indienen", "Defecte onderdelen binnen de garantietermijn worden op kosten van de leverancier vervangen.", [
    ["Defect onderdeel vastleggen@", "Serienummer en foto noteren | Aankoopdatum en garantietermijn opzoeken"],
    ["?Valt het onder garantie?", "Garantievoorwaarden van de leverancier controleren"],
    ["~Kosten doorbelasten aan klant", "Offerte voor reparatie maken | Akkoord vragen"],
    ["Claim indienen@", "Claimformulier invullen | Bewijs bijvoegen | Claim versturen naar de leverancier"],
    ["Terugzending regelen", "Verzendlabel aanvragen | Onderdeel verpakken en versturen"],
    ["Vergoeding verwerken@", "Creditnota controleren | Boeken op de inkooporder"],
  ], O),
];
