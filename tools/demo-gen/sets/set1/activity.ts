import type { Activity } from "../../src/types.ts";
const SB = "svc.storingsmelding-afhandelen", PO = "svc.planmatig-onderhoud-uitvoeren";

export const activity: Activity = {
  // Vier klaarstaande voorstellen voor Hoofd Service (p.hoofdservice): collega, AI, conflict en volgorde.
  proposals: [
    { key: "v.collega", origin: "colleague", kind: "edit", target: `${SB}.t2`, proposer: "p.monteur", visible_to: "p.hoofdservice", created: "-2d",
      title: "Urgentie: P1 ook bij uitval van verwarming in een zorginstelling",
      summary: "Joris stelt voor om uitval van verwarming bij een zorginstelling altijd als P1 te behandelen.",
      change: { text: "Urgentie bepalen: controleer of er gevaar is voor mensen of installatie, en of het een zorginstelling of kwetsbare klant betreft (dan altijd P1). Zoek het contractniveau en de responstijd op en ken de prioriteit toe." } },
    { key: "v.ai", origin: "ai", kind: "edit", target: `${SB}.t7`, proposer: "ai", visible_to: "p.hoofdservice", created: "-1d",
      title: "Afsluiten: klanttevredenheid na afloop vragen",
      summary: "Uit de leveringen blijkt dat AI-vragen over afronding vaak ontbreken. Voorstel: een korte tevredenheidsvraag toevoegen.",
      change: { text: "Melding afsluiten: laat de klant tekenen voor akkoord, verwerk onderdelen en uren, sluit de melding, informeer de klant en vraag in één zin hoe tevreden hij is." } },
    { key: "v.conflict.a", origin: "colleague", kind: "edit", target: `${PO}.t3`, proposer: "p.monteur", visible_to: "p.hoofdservice", created: "-3d", conflicts_with: "v.conflict.b",
      title: "Norm: afwijking vanaf 5% in plaats van 10%",
      summary: "Voorstel Joris: afwijkingen vanaf 5% van de fabrieksnorm markeren.",
      change: { text: "Alles binnen de norm? Vergelijk de meetwaarden met de fabrieksnorm en markeer elke afwijking van 5% of meer." } },
    { key: "v.conflict.b", origin: "colleague", kind: "edit", target: `${PO}.t3`, proposer: "u.svc.2", visible_to: "p.hoofdservice", created: "-1d", conflicts_with: "v.conflict.a",
      title: "Norm: afwijking pas vanaf 10% markeren",
      summary: "Voorstel collega: alleen afwijkingen vanaf 10% markeren om herhaalde meldingen te beperken.",
      change: { text: "Alles binnen de norm? Vergelijk de meetwaarden met de fabrieksnorm en markeer afwijkingen van 10% of meer." } },
    { key: "v.volgorde", origin: "colleague", kind: "order", target: PO, proposer: "u.svc.3", visible_to: "p.hoofdservice", created: "-4d",
      title: "Rapport terugkoppelen vóór het plannen van de volgende afspraak",
      summary: "Eerst het rapport naar de klant sturen, dan pas de volgende afspraak plannen.",
      change: { move: `${PO}.t6`, after: `${PO}.t4` } },
  ],
  deliveries: [
    { client: "Claude", user: "p.monteur", question: "Wat doe ik als een klant een verwarmingsstoring meldt en het is koud?", items: [`${SB}`, "r.klantcomm"], at: "-1d" },
    { client: "Claude", user: "p.monteur", question: "Welke veiligheidsregels gelden voor werken op een dak?", items: ["r.veilig"], at: "-2d" },
    { client: "Microsoft Copilot", user: "p.hoofdservice", question: "Hoe handel ik een klacht over een late monteur af?", items: ["svc.klacht-van-een-klant-afhandelen", "r.klantcomm"], at: "-2d" },
    { client: "Microsoft Copilot", user: "p.inkoper", question: "Wat is de inkoopgrens voor bestellingen zonder extra akkoord?", items: ["inkoop.inkoopproces", "r.inkoopgrens"], at: "-3d" },
    { client: "Claude", user: "p.inkoper", question: "Hoe beoordeel ik een nieuwe leverancier van pompen?", items: ["inkoop.leverancier-selecteren-en-beoordelen"], at: "-4d" },
    { client: "Claude", user: "p.fin", question: "Wat is de opvolgtrap bij een klant die niet betaalt?", items: ["fin.debiteuren-opvolgen", "r.betaling"], at: "-5d" },
    { client: "Microsoft Copilot", user: "p.hr", question: "Wat moet ik doen als een medewerker zich ziek meldt?", items: ["hr.verzuim-melden-en-begeleiden", "r.verzuim"], at: "-5d" },
    { client: "Claude", user: "p.kam", question: "Een monteur had bijna een val van een ladder. Wat nu?", items: ["kam.veiligheidsincident-melden-en-onderzoeken", "r.veilig"], at: "-6d" },
    { client: "Claude", user: "p.hoofdservice", question: "Mag ik een retour van € 4.800 zelf goedkeuren?", items: ["svc.retourafhandeling", "r.goedkeur"], at: "-1d" },
    { client: "Microsoft Copilot", user: "p.it", question: "Hoe vraag ik toegang aan tot het financiële systeem?", items: ["it.toegang-aanvragen"], at: "-7d" },
    { client: "Claude", user: "p.kam", question: "Wanneer moet de VCA-certificering worden verlengd?", items: ["kam.vca-certificering-verlengen"], at: "-8d" },
    { client: "Claude", user: "p.hoofdservice", question: "Hoe dien ik een garantieclaim in bij een leverancier?", items: ["svc.garantieclaim-bij-leverancier-indienen", "r.garantie"], at: "-9d" },
  ],
  // HR-vertrouwelijk: AI-toepassingen krijgen de HR-kennis niet.
  ai_rules: [
    { item: "afd.hr", effect: "block", client: null, note: "HR-dossiers en verzuim zijn vertrouwelijk" },
    { item: "r.salaris", effect: "block", client: null, note: "Salarisgegevens niet delen met AI" },
    { item: "r.verzuim", effect: "block", client: null, note: "Verzuimgesprekken zijn vertrouwelijk" },
  ],
};
