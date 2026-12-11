-- Modulariteit fix 8: de lagen van de bibliotheek worden gezaaid als de module aan gaat, niet bij elke nieuwe tenant.
-- De kern kent geen module bij naam: bij aanzetten roept hij `<schema>.on_enable(tenant)` aan als de module die heeft.
-- Bestaande tenants houden hun lagen (de seed doet niets als er al lagen zijn).

create or replace function app.tenant_modules_changed() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_schema text;
begin
  if new.enabled and (tg_op = 'INSERT' or not old.enabled) then
    select m.schema_name into v_schema from app.modules m where m.code = new.module_code;
    if v_schema is not null and to_regprocedure(format('%I.on_enable(uuid)', v_schema)) is not null then
      execute format('select %I.on_enable($1)', v_schema) using new.tenant_id;
    end if;
  end if;
  perform app.notify_access_change(coalesce(new.tenant_id, old.tenant_id));
  return null;
end $$;

create function gov_library.on_enable(p_tenant uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from gov_library.level_types where tenant_id = p_tenant) then
    return;
  end if;
  insert into gov_library.level_types (tenant_id, name, position)
    select p_tenant, (array['Organisatiebreed', 'Afdeling', 'Proces', 'Taak', 'Stap'])[g.p], g.p from generate_series(1, 5) g(p);
end $$;
revoke all on function gov_library.on_enable(uuid) from public;

drop trigger gov_library_seed_levels on app.tenants;
drop function gov_library.seed_levels();
