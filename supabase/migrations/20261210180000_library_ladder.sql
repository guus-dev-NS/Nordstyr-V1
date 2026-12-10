-- Vaste bibliotheekladder (besluit Guus 10 dec 2026): Bibliotheek > Kast > Proces > Taak > Stap.
-- Volgorde en diepte liggen vast (position 1..5, elke tenant heeft ze alle vijf); alleen de namen zijn per tenant aan te passen.
--   1 Bibliotheek: organisatieniveau (strategie, missie, visie, bestuursbesluiten); staat bovenaan, heeft geen kinderen.
--   2 Kast: afdeling; staat bovenaan.
--   3..5: elk kind staat precies één laag onder zijn ouder (Kast > Proces > Taak > Stap).
-- Organisatiebrede kasten (org_wide) blijven voorlopig vrij: die verhuizen naar referentiedata onder Instellingen.

-- ---------------------------------------------------------------------------
-- 1. Bestaande data naar de ladder
-- ---------------------------------------------------------------------------
-- Gewenste laag per knoop: wortel = 1 als hij nu op de eerste laag staat en geen kinderen heeft, anders 2 (kast);
-- daaronder diepte + 2.
create temporary table ladder_fix as
with recursive first_pos as (
  select tenant_id, min(position) as p from gov_library.level_types group by tenant_id
), t as (
  select n.id, n.tenant_id, n.org_wide,
         case when lt.position = fp.p and not exists (select 1 from gov_library.nodes c where c.parent_id = n.id) then 1 else 2 end as want
  from gov_library.nodes n
  join gov_library.level_types lt on lt.id = n.level_type_id
  join first_pos fp on fp.tenant_id = n.tenant_id
  where n.parent_id is null
  union all
  select n.id, n.tenant_id, t.org_wide, t.want + 1
  from gov_library.nodes n join t on n.parent_id = t.id
)
select id, tenant_id, case when org_wide then least(want, 5) else want end as want, want > 5 and not org_wide as too_deep from t;

do $$
begin
  if exists (select 1 from ladder_fix where too_deep) then
    raise exception 'Bibliotheek dieper dan 5 lagen; ruim eerst op (% items)', (select count(*) from ladder_fix where too_deep);
  end if;
end $$;

-- Lagen per tenant precies 1..5: bestaande rijen hergebruiken op volgorde, ontbrekende aanvullen, de rest weg.
alter table gov_library.level_types drop constraint if exists level_types_position_check;
update gov_library.level_types set position = position + 1000;
with ranked as (
  select id, row_number() over (partition by tenant_id order by position, id) as rn from gov_library.level_types
)
update gov_library.level_types lt set position = r.rn::int from ranked r where r.id = lt.id and r.rn <= 5;
insert into gov_library.level_types (tenant_id, name, position)
  select t.id, '', g.p from app.tenants t cross join generate_series(1, 5) g(p)
  where not exists (select 1 from gov_library.level_types lt where lt.tenant_id = t.id and lt.position = g.p);
update gov_library.level_types set is_fixed = false, name = (array['Bibliotheek', 'Kast', 'Proces', 'Taak', 'Stap'])[position]
  where position <= 5;

update gov_library.nodes n set level_type_id = lt.id
  from ladder_fix f join gov_library.level_types lt on lt.tenant_id = f.tenant_id and lt.position = f.want
  where n.id = f.id and n.level_type_id <> lt.id;

drop table ladder_fix;
drop trigger a_reassign on gov_library.level_types;
drop function gov_library.level_type_before_delete();
delete from gov_library.level_types where position > 5;
alter table gov_library.level_types add constraint level_types_position_check check (position between 1 and 5);

-- ---------------------------------------------------------------------------
-- 2. Lagen: vast. Nieuwe tenant krijgt ze automatisch; alleen de naam is te wijzigen; verwijderen alleen met de tenant.
-- ---------------------------------------------------------------------------
create function gov_library.seed_levels() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into gov_library.level_types (tenant_id, name, position)
    select new.id, (array['Bibliotheek', 'Kast', 'Proces', 'Taak', 'Stap'])[g.p], g.p from generate_series(1, 5) g(p);
  return new;
end $$;
create trigger gov_library_seed_levels after insert on app.tenants
  for each row execute function gov_library.seed_levels();

create function gov_library.level_types_fixed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from app.tenants where id = old.tenant_id) then   -- anders wordt de tenant gewist
      raise exception 'De lagen van de bibliotheek liggen vast; je kunt alleen de naam wijzigen.' using errcode = '23514', hint = 'user';
    end if;
    return old;
  end if;
  if new.position <> old.position or new.tenant_id <> old.tenant_id then
    raise exception 'De lagen van de bibliotheek liggen vast; je kunt alleen de naam wijzigen.' using errcode = '23514', hint = 'user';
  end if;
  return new;
end $$;
create trigger fixed before update or delete on gov_library.level_types
  for each row execute function gov_library.level_types_fixed();

-- Toevoegen kan alleen nog via de seed-trigger (security definer); beheer wijzigt alleen namen.
drop policy manage_insert on gov_library.level_types;
drop policy manage_delete on gov_library.level_types;
alter table gov_library.level_types add constraint level_types_name_check check (length(trim(name)) > 0);

-- ---------------------------------------------------------------------------
-- 3. Ladderregel op knopen
-- ---------------------------------------------------------------------------
create function gov_library.level_pos(p_type uuid) returns int
language sql stable security definer set search_path = '' as $$
  select position from gov_library.level_types where id = p_type
$$;

create function gov_library.ladder_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_pos int := gov_library.level_pos(new.level_type_id);
  v_ppos int;
  v_names text[];
begin
  if tg_op = 'UPDATE' and new.parent_id is not distinct from old.parent_id and new.level_type_id = old.level_type_id
     and new.org_wide = old.org_wide then
    return new;
  end if;
  -- Organisatiebreed (zelf of een voorouder): voorlopig vrij.
  if new.org_wide or exists (
      with recursive up as (select id, parent_id, org_wide from gov_library.nodes where id = new.parent_id
        union all select n.id, n.parent_id, n.org_wide from gov_library.nodes n join up on n.id = up.parent_id)
      select 1 from up where org_wide) then
    return new;
  end if;
  select array_agg(name order by position) into v_names from gov_library.level_types where tenant_id = new.tenant_id;
  if new.parent_id is null then
    if v_pos > 2 then
      raise exception 'Een % hoort onder een %.', lower(v_names[v_pos]), lower(v_names[v_pos - 1])
        using errcode = '23514', hint = 'user';
    end if;
  else
    v_ppos := (select gov_library.level_pos(level_type_id) from gov_library.nodes where id = new.parent_id);
    if v_ppos = 1 or v_ppos = 5 then
      raise exception 'Onder een % kan niets meer.', lower(v_names[v_ppos]) using errcode = '23514', hint = 'user';
    end if;
    if v_pos <> v_ppos + 1 then
      raise exception 'Onder een % hoort een %.', lower(v_names[v_ppos]), lower(v_names[v_ppos + 1])
        using errcode = '23514', hint = 'user';
    end if;
  end if;
  if tg_op = 'UPDATE' and exists (select 1 from gov_library.nodes c
      where c.parent_id = new.id and gov_library.level_pos(c.level_type_id) <> v_pos + 1) then
    raise exception 'De laag past niet meer bij wat eronder hangt.' using errcode = '23514', hint = 'user';
  end if;
  return new;
end $$;
create trigger ladder before insert or update of parent_id, level_type_id, org_wide on gov_library.nodes
  for each row execute function gov_library.ladder_check();

revoke execute on function gov_library.seed_levels(), gov_library.level_types_fixed(), gov_library.ladder_check() from public;
revoke execute on function gov_library.level_pos(uuid) from public;
