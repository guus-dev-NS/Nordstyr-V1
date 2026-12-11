-- Geen bibliotheekbeeldspraak meer in het product (besluit Guus 11 dec 2026):
-- laag 1 Bibliotheek -> Organisatiebreed, laag 2 Kast -> Afdeling. Alleen standaardnamen; eigen aanpassingen per tenant blijven staan.
update gov_library.level_types set name = 'Organisatiebreed' where position = 1 and name = 'Bibliotheek';
update gov_library.level_types set name = 'Afdeling' where position = 2 and name = 'Kast';

create or replace function gov_library.seed_levels() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into gov_library.level_types (tenant_id, name, position)
    select new.id, (array['Organisatiebreed', 'Afdeling', 'Proces', 'Taak', 'Stap'])[g.p], g.p from generate_series(1, 5) g(p);
  return new;
end $$;

update app.modules set name = 'Kennisbank (afdelingen, processen, taken, stappen)' where code = 'gov_library' and name like 'Bibliotheek%';
