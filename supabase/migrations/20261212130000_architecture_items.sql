-- Architectuurplaat, stap 1 (besluiten Guus 12 dec 2026): systemen en dataobjecten als soorten onderwerp in
-- Richtlijnen & bronnen (module ref_data). Koppelingen en de brug naar processen lopen later via app.links.
--   items.kind          topic (bestaand) | system | data_object; vast na aanmaken.
--   items.is_nordstyr   NordStyr zelf als systeem (max. één per tenant); zijn koppelingen leidt de graaf-API af.
--   versies             de velden staan in item_versions.content, dus met concept, voorstel, goedkeuring door de
--                       eigenaar en versiegeschiedenis zoals elk onderwerp. Vorm per soort (geen andere sleutels):
--     system       {"text": md, "system": {"catalog_name", "vendor", "layer", "role", "hosting", "eu", "status"}}
--                  layer front_office|back_office|data|ai, status in_use|phasing_out (verplicht), eu boolean, rest tekst.
--                  catalog_name = naam uit de connectie-store-catalogus (apps/web/src/connections/catalog.ts) of leeg.
--     data_object  {"text": md, "data_object": {"description", "source_system"}}
--                  source_system = id van het systeem dat bron van waarheid is (zelfde tenant, soort system) of leeg.
-- Nieuwe kastcategorie 'architecture' voor de kast met systemen en dataobjecten.

alter table ref_data.cabinets drop constraint cabinets_category_check;
alter table ref_data.cabinets add constraint cabinets_category_check
  check (category in ('hr', 'legal', 'compliance', 'brand', 'architecture', 'other'));

alter table ref_data.items
  add column kind text not null default 'topic' check (kind in ('topic', 'system', 'data_object')),
  add column is_nordstyr boolean not null default false,
  add constraint items_nordstyr_is_system check (not is_nordstyr or kind = 'system');
create unique index items_one_nordstyr on ref_data.items (tenant_id) where is_nordstyr;
create index on ref_data.items (tenant_id, kind);

-- Soort en NordStyr-vlag liggen vast: een systeem wordt geen onderwerp (versies en verbanden hangen ervan af).
create function ref_data.items_kind_fixed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.kind <> old.kind or new.is_nordstyr <> old.is_nordstyr then
    raise exception 'De soort van een onderwerp ligt vast.' using errcode = '23514', hint = 'user';
  end if;
  return new;
end $$;
create trigger kind_fixed before update on ref_data.items
  for each row execute function ref_data.items_kind_fixed();

-- Velden per soort controleren. Geeft null als het klopt, anders de reden.
create function ref_data.profile_error(p_tenant uuid, p_kind text, c jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare p jsonb; k text; src uuid;
begin
  if p_kind = 'topic' then return null; end if;
  if jsonb_typeof(c) <> 'object' or jsonb_typeof(c -> 'text') is distinct from 'string' then
    return 'inhoud mist tekst';
  end if;
  if exists (select 1 from jsonb_object_keys(c) x where x not in ('text', p_kind, 'format')) then
    return 'onbekend veld in inhoud';
  end if;
  p := c -> p_kind;
  if jsonb_typeof(p) is distinct from 'object' then return 'velden ontbreken'; end if;

  if p_kind = 'system' then
    for k in select jsonb_object_keys(p) loop
      if k not in ('catalog_name', 'vendor', 'layer', 'role', 'hosting', 'eu', 'status') then
        return format('onbekend veld %s', k);
      end if;
    end loop;
    if (p ->> 'layer') is null or (p ->> 'layer') not in ('front_office', 'back_office', 'data', 'ai') then
      return 'laag moet front_office, back_office, data of ai zijn';
    end if;
    if (p ->> 'status') is null or (p ->> 'status') not in ('in_use', 'phasing_out') then
      return 'status moet in_use of phasing_out zijn';
    end if;
    if p ? 'eu' and jsonb_typeof(p -> 'eu') not in ('boolean', 'null') then return 'eu moet ja/nee zijn'; end if;
    foreach k in array array['catalog_name', 'vendor', 'hosting'] loop
      if p ? k and (jsonb_typeof(p -> k) not in ('string', 'null') or char_length(p ->> k) > 100) then
        return format('%s: tekst tot 100 tekens', k);
      end if;
    end loop;
    if p ? 'role' and (jsonb_typeof(p -> 'role') not in ('string', 'null') or char_length(p ->> 'role') > 500) then
      return 'role: tekst tot 500 tekens';
    end if;
    return null;
  end if;

  -- data_object
  for k in select jsonb_object_keys(p) loop
    if k not in ('description', 'source_system') then return format('onbekend veld %s', k); end if;
  end loop;
  if p ? 'description' and (jsonb_typeof(p -> 'description') not in ('string', 'null')
                            or char_length(p ->> 'description') > 2000) then
    return 'description: tekst tot 2000 tekens';
  end if;
  if jsonb_typeof(p -> 'source_system') = 'string' then
    begin src := (p ->> 'source_system')::uuid;
    exception when invalid_text_representation then return 'source_system is geen id'; end;
    if not exists (select 1 from ref_data.items i where i.id = src and i.tenant_id = p_tenant and i.kind = 'system') then
      return 'source_system is geen systeem';
    end if;
  elsif p ? 'source_system' and jsonb_typeof(p -> 'source_system') <> 'null' then
    return 'source_system is geen id';
  end if;
  return null;
end $$;
revoke all on function ref_data.profile_error(uuid, text, jsonb) from public;
grant execute on function ref_data.profile_error(uuid, text, jsonb) to nordstyr_user;

create function ref_data.versions_check_profile() returns trigger
language plpgsql set search_path = '' as $$
declare err text;
begin
  if tg_op = 'UPDATE' and new.content = old.content then return new; end if;
  select ref_data.profile_error(new.tenant_id, i.kind, new.content) into err
  from ref_data.items i where i.tenant_id = new.tenant_id and i.id = new.item_id;
  if err is not null then
    raise exception 'Ongeldige inhoud: %', err using errcode = '23514', hint = 'user';
  end if;
  return new;
end $$;
create trigger check_profile before insert or update of content on ref_data.item_versions
  for each row execute function ref_data.versions_check_profile();
