# demo-gen

Deterministische generator + validator voor demodatasets (ontwerp: "Ontwerp demodataset en laad-/wisfunctie"). Geen dependencies; Node 22 draait de TypeScript direct.

- `pnpm demo:test` tests. `pnpm demo:gen <set> [uit.json]` genereert `sets/<set>/spec.ts` naar een pakket (standaard `tools/demo-gen/out/`, genegeerd door git) en valideert het. `node tools/demo-gen/src/cli.ts validate <pakket.json>`.
- Pakketformaat: `src/types.ts` (format 1). Sleutels i.p.v. ids (loader: `uuid5(sleutel, tenant-id)`), tijden relatief (`-45d`), lagen methodiekneutraal (afdeling/proces/taak/stap).
- Configureerbaar per set in `spec.ts`: `linkKinds` (moet aansluiten op `app.links`, PR 157), systeemlandschap-lijsten (laag, status, hosting, frequentie, techniek), `targets` (stoplichtverdeling).
- Systeemlandschap (`landscape`): systemen (naam uit de connectie-catalogus `apps/web/src/connections/catalog.ts`, of eigen), dataobjecten met eigenaar en bronsysteem, koppelingen (richting, objecten, frequentie, techniek, verbandsoort `exchanges_with`), taak-gebruikt-systeem en proces-maakt/wijzigt-dataobject. NordStyr zelf (`self`) hoort erin met minstens één Capture- en één Deliver-koppeling. De loader slaat deze sectie over tot het datamodel (thread "Bouw datamodel voor architectuurplaat") er is.
- Validator (blokkerend in CI): ladder, eigenaars (mens, manager, eigen afdeling), uitvoerders, flow zonder kringen, takken/parallel/afhankelijkheden onder één ouder, verbanden, richtlijnen, landschap, geen echte namen (@demo.invalid + verboden woorden), stoplichtverdeling vanaf `min_processes`.
- Set 1 (installatie- en servicebedrijf, ~500/4.000/15.000) komt in een eigen PR; `sets/voorbeeld` is alleen een kleine voorbeeldset.
