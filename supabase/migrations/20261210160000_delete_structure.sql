-- Structuur verwijderen met doorschuiven (besluit Guus 10 dec 2026, optie A).
-- Wat eraan hangt schuift door, altijd naar de veilige kant (minder zicht, nooit meer):
--   afdeling  -> sub-afdelingen en bibliotheekitems naar de bovenliggende afdeling; toewijzingen in de
--                afdeling vervallen (cascade); grants op de afdeling vervallen.
--   niveau    -> toewijzingen naar het eerstvolgende lagere niveau (anders geen niveau);
--                bibliotheekitems naar het eerstvolgende hogere niveau (anders lager, anders geen).
--   laag      -> bibliotheekitems naar de laag erboven (anders eronder).
-- Het laatste stuk (hoofdafdeling, laatste laag; geen onderliggende afdelingen, items of toewijzingen meer) kan weg zodra er niets meer aan hangt.
-- Meldingen voor de gebruiker: hint 'user' (de API toont dan de tekst, anders een algemene melding).

-- Kern ------------------------------------------------------------------------
create function app.departments_before_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from app.tenants where id = old.tenant_id) then return old; end if;  -- tenant wordt gewist
  if old.parent_id is null and exists (select 1 from app.departments d where d.tenant_id = old.tenant_id and d.parent_id = old.id) then
    raise exception 'De hoofdafdeling heeft nog onderliggende afdelingen. Verwijder die eerst.'
      using errcode = '23503', hint = 'user';
  end if;
  -- Toewijzingen op de hoofdafdeling vervallen niet stilzwijgend (anders sluit de beheerder zichzelf buiten).
  if old.parent_id is null and exists (select 1 from app.user_roles r where r.tenant_id = old.tenant_id and r.department_id = old.id) then
    raise exception 'Er zijn nog roltoewijzingen op de hoofdafdeling. Zet die eerst op organisatiebreed of verwijder ze.'
      using errcode = '23503', hint = 'user';
  end if;
  update app.departments set parent_id = old.parent_id where tenant_id = old.tenant_id and parent_id = old.id;
  return old;
end $$;
create trigger a_reassign before delete on app.departments
  for each row execute function app.departments_before_delete();

create function app.org_levels_before_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from app.tenants where id = old.tenant_id) then return old; end if;  -- tenant wordt gewist
  update app.user_roles set org_level_id = (
      select l.id from app.org_levels l where l.tenant_id = old.tenant_id and l.id <> old.id and l.rank >= old.rank
      order by l.rank, l.name limit 1)
    where tenant_id = old.tenant_id and org_level_id = old.id;
  return old;
end $$;
create trigger a_reassign before delete on app.org_levels
  for each row execute function app.org_levels_before_delete();

-- Module gov_library (verwijst naar de kern, niet andersom) --------------------
create function gov_library.department_before_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from app.tenants where id = old.tenant_id) then return old; end if;  -- tenant wordt gewist
  if old.parent_id is null and exists (select 1 from gov_library.nodes n where n.tenant_id = old.tenant_id and n.department_id = old.id) then
    raise exception 'Er hangen nog bibliotheekitems aan deze afdeling. Verplaats of verwijder die eerst.'
      using errcode = '23503', hint = 'user';
  end if;
  update gov_library.nodes set department_id = old.parent_id where tenant_id = old.tenant_id and department_id = old.id;
  delete from gov_library.grants where tenant_id = old.tenant_id and subject_type = 'department' and subject_id = old.id;
  return old;
end $$;
create trigger gov_library_reassign before delete on app.departments
  for each row execute function gov_library.department_before_delete();

create function gov_library.org_level_before_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from app.tenants where id = old.tenant_id) then return old; end if;  -- tenant wordt gewist
  update gov_library.nodes set org_level_id = (
      select l.id from app.org_levels l where l.tenant_id = old.tenant_id and l.id <> old.id
      order by (l.rank > old.rank), case when l.rank <= old.rank then -l.rank else l.rank end, l.name limit 1)
    where tenant_id = old.tenant_id and org_level_id = old.id;
  return old;
end $$;
create trigger gov_library_reassign before delete on app.org_levels
  for each row execute function gov_library.org_level_before_delete();

create function gov_library.level_type_before_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_to uuid;
begin
  if not exists (select 1 from app.tenants where id = old.tenant_id) then return old; end if;  -- tenant wordt gewist
  select t.id into v_to from gov_library.level_types t where t.tenant_id = old.tenant_id and t.id <> old.id
    order by (t.position > old.position), case when t.position <= old.position then -t.position else t.position end, t.name limit 1;
  if v_to is null and exists (select 1 from gov_library.nodes n where n.tenant_id = old.tenant_id and n.level_type_id = old.id) then
    raise exception 'Dit is de laatste laag en er staan nog items in de bibliotheek. Verwijder die eerst.'
      using errcode = '23503', hint = 'user';
  end if;
  update gov_library.nodes set level_type_id = v_to where tenant_id = old.tenant_id and level_type_id = old.id;
  return old;
end $$;
create trigger a_reassign before delete on gov_library.level_types
  for each row execute function gov_library.level_type_before_delete();

revoke execute on function app.departments_before_delete(), app.org_levels_before_delete(),
  gov_library.department_before_delete(), gov_library.org_level_before_delete(),
  gov_library.level_type_before_delete() from public;
