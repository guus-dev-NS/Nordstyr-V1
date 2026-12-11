-- Kompas (laag 1): organisatiebrede stukken (strategie, missie, visie, bestuursbesluiten).
-- 1) Beheerder (access.manage) mag een Kompas-stuk zonder afdeling maken; sinds de ref_data-migratie kon dat niemand
--    zonder node.own in een afdeling. 2) Laag 1 heet voortaan Kompas (alleen de naam; per tenant nog aan te passen).
drop policy node_insert on gov_library.nodes;
create policy node_insert on gov_library.nodes for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and owner_user_id = app.current_user_id() and (
    (parent_id is null and app.has_permission('node.own', department_id))
    or (parent_id is null and department_id is null and exists (select 1 from gov_library.level_types lt where lt.id = level_type_id and lt.position = 1)
        and app.has_permission('access.manage'))
    or (parent_id is not null and gov_library.can(parent_id, 'own'))));

update gov_library.level_types set name = 'Kompas' where position = 1 and name = 'Organisatiebreed';

create or replace function gov_library.on_enable(p_tenant uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from gov_library.level_types where tenant_id = p_tenant) then
    return;
  end if;
  insert into gov_library.level_types (tenant_id, name, position)
    select p_tenant, (array['Kompas', 'Afdeling', 'Proces', 'Taak', 'Stap'])[g.p], g.p from generate_series(1, 5) g(p);
end $$;
