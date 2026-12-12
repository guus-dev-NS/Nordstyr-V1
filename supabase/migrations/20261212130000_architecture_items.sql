-- Architectuurplaat (besluiten Guus 12 dec 2026): systemen en dataobjecten als soorten onderwerp in Richtlijnen &
-- bronnen (module ref_data); koppelingen en de brug naar processen als verbandsoorten in app.links.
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

-- ---------------------------------------------------------------------------
-- Kern: drie nieuwe verbandsoorten (vaste lijst 5 -> 8) en attributen per verband.
--   exchanges_data_with  {direction: one_way|two_way, data_objects: [id], frequency, technique, middleware?}
--   maintains_data       {action: create|update}
--   overige soorten      {} (geen attributen)
-- Attributen wijzigen alleen zolang het een voorstel is, door de voorsteller (zoals de toelichting); daarna
-- intrekken en opnieuw voorstellen.
alter table app.links drop constraint links_kind_check;
alter table app.links add constraint links_kind_check check (kind in ('depends_on', 'feeds_into', 'complies_with',
  'conflicts_with', 'see_also', 'exchanges_data_with', 'uses_system', 'maintains_data'));

create function app.link_attributes_error(p_kind text, a jsonb) returns text
language plpgsql immutable set search_path = '' as $$
declare k text;
begin
  if jsonb_typeof(a) is distinct from 'object' then return 'attributen moeten een object zijn'; end if;
  if p_kind = 'exchanges_data_with' then
    for k in select jsonb_object_keys(a) loop
      if k not in ('direction', 'data_objects', 'frequency', 'technique', 'middleware') then
        return format('onbekend attribuut %s', k);
      end if;
    end loop;
    if (a ->> 'direction') is null or (a ->> 'direction') not in ('one_way', 'two_way') then
      return 'direction moet one_way of two_way zijn';
    end if;
    if a ? 'frequency' and (a ->> 'frequency') not in ('realtime', 'hourly', 'daily', 'weekly', 'monthly', 'on_demand') then
      return 'onbekende frequentie';
    end if;
    if a ? 'technique' and (a ->> 'technique') not in ('api', 'file', 'middleware', 'other') then
      return 'onbekende techniek';
    end if;
    if a ? 'middleware' and (jsonb_typeof(a -> 'middleware') <> 'string' or char_length(a ->> 'middleware') > 100) then
      return 'middleware: tekst tot 100 tekens';
    end if;
    if a ? 'data_objects' and (jsonb_typeof(a -> 'data_objects') <> 'array' or jsonb_array_length(a -> 'data_objects') > 50) then
      return 'data_objects: lijst van max. 50';
    end if;
    return null;
  elsif p_kind = 'maintains_data' then
    if exists (select 1 from jsonb_object_keys(a) x where x <> 'action')
       or (a ->> 'action') is null or (a ->> 'action') not in ('create', 'update') then
      return 'action moet create of update zijn';
    end if;
    return null;
  elsif a <> '{}'::jsonb then
    return 'deze soort heeft geen attributen';
  end if;
  return null;
end $$;

alter table app.links add column attributes jsonb not null default '{}'::jsonb
  check (app.link_attributes_error(kind, attributes) is null);

create function app.links_attributes_frozen() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.attributes is distinct from old.attributes
     and (old.status <> 'proposed' or new.status <> 'proposed' or old.proposed_by is distinct from app.current_user_id()) then
    raise exception 'Attributen van een verband liggen vast; trek het in en stel een nieuw voor.' using errcode = '23514', hint = 'user';
  end if;
  return new;
end $$;
create trigger attributes_frozen before update of attributes on app.links
  for each row execute function app.links_attributes_frozen();

-- ---------------------------------------------------------------------------
-- Verbanden van de plaat (soorten in app.links, besluit Guus 12 dec): ref_data bewaakt dat de punten kloppen.
--   exchanges_data_with  systeem -> systeem; attributes.data_objects = dataobjecten uit dezelfde tenant
--   uses_system          item uit een andere module (taak) -> systeem
--   maintains_data       item uit een andere module (proces) -> dataobject
-- Andere soorten (zie ook, moet voldoen aan, ...) mogen ook naar systemen en dataobjecten wijzen.
create function ref_data.links_check_architecture() returns trigger
language plpgsql set search_path = '' as $$
declare fk text; tk text; d jsonb;
begin
  if new.kind not in ('exchanges_data_with', 'uses_system', 'maintains_data') then return new; end if;
  select i.kind into fk from ref_data.items i
    where new.from_module = 'ref_data' and i.tenant_id = new.tenant_id and i.id = new.from_id;
  select i.kind into tk from ref_data.items i
    where new.to_module = 'ref_data' and i.tenant_id = new.tenant_id and i.id = new.to_id;
  if new.kind = 'exchanges_data_with' then
    if fk is distinct from 'system' or tk is distinct from 'system' then
      raise exception 'Een koppeling loopt van systeem naar systeem.' using errcode = '23514', hint = 'user';
    end if;
    for d in select * from jsonb_array_elements(coalesce(new.attributes -> 'data_objects', '[]'::jsonb)) loop
      if jsonb_typeof(d) <> 'string' or (d #>> '{}') !~* '^[0-9a-f-]{36}$' or not exists (
           select 1 from ref_data.items i where i.tenant_id = new.tenant_id
             and i.id = (d #>> '{}')::uuid and i.kind = 'data_object') then
        raise exception 'Een koppeling noemt alleen bestaande dataobjecten.' using errcode = '23514', hint = 'user';
      end if;
    end loop;
  elsif new.kind = 'uses_system' then
    if new.from_module = 'ref_data' or tk is distinct from 'system' then
      raise exception '"Gebruikt systeem" loopt van een taak naar een systeem.' using errcode = '23514', hint = 'user';
    end if;
  else
    if new.from_module = 'ref_data' or tk is distinct from 'data_object' then
      raise exception '"Maakt/wijzigt dataobject" loopt van een proces naar een dataobject.' using errcode = '23514', hint = 'user';
    end if;
  end if;
  return new;
end $$;
create trigger ref_data_check before insert or update on app.links
  for each row execute function ref_data.links_check_architecture();
