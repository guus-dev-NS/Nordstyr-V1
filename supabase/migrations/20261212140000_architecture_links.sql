-- Architectuurplaat, stap 2 (besluit Guus 12 dec 2026): koppelingen en de brug naar processen als verbandsoorten
-- in app.links (vaste lijst 5 -> 8), met attributen per verband. Systemen en dataobjecten: 20261212130000.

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
