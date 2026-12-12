-- Kennisverbanden (second brain, stap 1; besluiten Guus 12 dec 2026).
-- Eén generieke kerntabel voor getypeerde verbanden tussen items uit elke module (kennisbank, richtlijnen & bronnen).
-- De ladder (parent_id) blijft de ruggengraat van eigenaarschap en wordt hier NIET opgeslagen; de graaf-API leidt
-- die af als soort 'part_of'. Bestaande flow-afhankelijkheden en richtlijnkoppelingen blijven (later: migratie
-- naar depends_on / complies_with zonder schemawijziging hier).
--
-- Kern kent geen module bij naam. Elke module met een schema levert (de kern roept ze dynamisch aan):
--   <schema>.link_visible(ids uuid[]) returns setof uuid  -- welke ids mag de huidige gebruiker zien
--   <schema>.link_owns(id uuid) returns boolean            -- is de huidige gebruiker eigenaar (beslist)
--   <schema>.link_hidden() returns bigint                  -- hoeveel items ziet hij niet (anonieme punten)
--
-- Regels: zichtbaar = beide punten zichtbaar. Nieuw verband = altijd voorstel (ook van AI). Eigenaar van de BRON
-- keurt goed of wijst af; eigenaar van het DOEL kan bezwaar maken (status objected; meldingen = stap 2).
-- Soort, bron en doel zijn onveranderlijk: wijzigen = intrekken + nieuw verband. Geschiedenis = audit trail.

create table app.links (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references app.tenants (id) on delete cascade,
  from_module   text not null references app.modules (code),
  from_id       uuid not null,                          -- item in from_module; geen FK (kern kent geen module)
  to_module     text not null references app.modules (code),
  to_id         uuid not null,
  kind          text not null check (kind in ('depends_on', 'feeds_into', 'complies_with', 'conflicts_with', 'see_also')),
  note          text check (char_length(note) <= 1000),  -- toelichting van de voorsteller
  origin        text not null default 'user' check (origin in ('user', 'ai', 'import')),
  status        text not null default 'proposed' check (status in ('proposed', 'active', 'objected', 'rejected', 'retired')),
  proposed_by   uuid,
  proposed_at   timestamptz not null default now(),
  decided_by    uuid,
  decided_at    timestamptz,
  review_note   text check (char_length(review_note) <= 1000),  -- reden afwijzen, bezwaar of intrekken
  unique (tenant_id, id),
  check (from_id <> to_id),
  foreign key (tenant_id, proposed_by) references app.users (tenant_id, id),
  foreign key (tenant_id, decided_by) references app.users (tenant_id, id)
);
-- Eén levend verband per bron, doel en soort.
create unique index links_live on app.links (tenant_id, from_id, to_id, kind)
  where status in ('proposed', 'active', 'objected');
create index on app.links (tenant_id, to_id);
alter table app.links enable row level security;
alter table app.links force row level security;
create trigger audit after insert or update or delete on app.links
  for each row execute function app.audit_row();

-- ---------------------------------------------------------------------------
-- Kern: dynamische aanroep van de modulehooks. Uitgeschakelde module of geen hook = niets zichtbaar.
create function app.link_schema(p_module text) returns text
language sql stable set search_path = '' as $$
  select m.schema_name from app.modules m where m.code = p_module and app.module_enabled(m.code)
$$;

create function app.link_visible_ids(p_module text, p_ids uuid[]) returns setof uuid
language plpgsql stable set search_path = '' as $$
declare s text := app.link_schema(p_module);
begin
  if s is null or to_regprocedure(format('%I.link_visible(uuid[])', s)) is null then return; end if;
  return query execute format('select * from %I.link_visible($1)', s) using p_ids;
end $$;

create function app.link_item_visible(p_module text, p_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from app.link_visible_ids(p_module, array[p_id]))
$$;

create function app.link_owns(p_module text, p_id uuid) returns boolean
language plpgsql stable set search_path = '' as $$
declare s text := app.link_schema(p_module); r boolean;
begin
  if s is null or to_regprocedure(format('%I.link_owns(uuid)', s)) is null then return false; end if;
  execute format('select %I.link_owns($1)', s) into r using p_id;
  return coalesce(r, false);
end $$;

-- Aantal items per module dat de gebruiker niet ziet (alleen een getal: geen ids, titels of afdelingen).
create function app.link_hidden() returns table (module text, hidden bigint)
language plpgsql stable set search_path = '' as $$
declare m record; n bigint;
begin
  for m in select code, schema_name from app.modules
           where schema_name is not null and app.module_enabled(code) order by code loop
    if to_regprocedure(format('%I.link_hidden()', m.schema_name)) is not null then
      execute format('select %I.link_hidden()', m.schema_name) into n;
      module := m.code; hidden := coalesce(n, 0); return next;
    end if;
  end loop;
end $$;

revoke all on function app.link_schema(text), app.link_visible_ids(text, uuid[]), app.link_item_visible(text, uuid),
  app.link_owns(text, uuid), app.link_hidden() from public;
grant execute on function app.link_schema(text), app.link_visible_ids(text, uuid[]), app.link_item_visible(text, uuid),
  app.link_owns(text, uuid), app.link_hidden() to nordstyr_user;

-- ---------------------------------------------------------------------------
-- Invullen en bewaken. Insert: altijd voorstel van de huidige gebruiker, punt moet bestaan en zichtbaar zijn.
create function app.links_fill() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.proposed_by := app.current_user_id();
    new.proposed_at := now();
    new.status := 'proposed';
    new.decided_by := null; new.decided_at := null; new.review_note := null;
    return new;
  end if;
  if (new.tenant_id, new.from_module, new.from_id, new.to_module, new.to_id, new.kind, new.origin, new.proposed_by, new.proposed_at)
     is distinct from (old.tenant_id, old.from_module, old.from_id, old.to_module, old.to_id, old.kind, old.origin, old.proposed_by, old.proposed_at) then
    raise exception 'Bron, doel en soort van een verband liggen vast; trek het in en stel een nieuw voor.' using errcode = '23514', hint = 'user';
  end if;
  if new.status = old.status then
    -- Alleen de toelichting, en alleen door de voorsteller zolang het een voorstel is.
    if old.status <> 'proposed' or old.proposed_by is distinct from app.current_user_id()
       or new.review_note is distinct from old.review_note or new.decided_by is distinct from old.decided_by
       or new.decided_at is distinct from old.decided_at then
      raise exception 'Dit verband kun je niet wijzigen.' using errcode = '23514', hint = 'user';
    end if;
    return new;
  end if;
  -- Overgangen. Bron-eigenaar beslist; doel-eigenaar mag alleen bezwaar maken op een actief verband.
  if (old.status, new.status) in (('proposed', 'active'), ('proposed', 'rejected'), ('objected', 'active'),
                                  ('objected', 'retired'), ('active', 'retired')) then
    if not app.link_owns(old.from_module, old.from_id) then
      raise exception 'Alleen de eigenaar van de bron beslist over dit verband.' using errcode = '23514', hint = 'user';
    end if;
  elsif (old.status, new.status) = ('active', 'objected') then
    if not app.link_owns(old.to_module, old.to_id) then
      raise exception 'Alleen de eigenaar van het doel kan bezwaar maken.' using errcode = '23514', hint = 'user';
    end if;
  else
    raise exception 'Deze statuswijziging kan niet (% naar %).', old.status, new.status using errcode = '23514', hint = 'user';
  end if;
  new.decided_by := app.current_user_id();
  new.decided_at := now();
  return new;
end $$;
create trigger fill before insert or update on app.links for each row execute function app.links_fill();

-- Zien = tenant + beide punten zichtbaar (onzichtbaar = 404, ook voor het verband).
create policy link_read on app.links for select to nordstyr_user
  using (tenant_id = app.current_tenant()
         and app.link_item_visible(from_module, from_id) and app.link_item_visible(to_module, to_id));
create policy link_insert on app.links for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and app.current_user_id() is not null
              and app.link_item_visible(from_module, from_id) and app.link_item_visible(to_module, to_id));
-- Wie wat mag bij een update bewaakt de trigger; de policy eist zicht op beide punten.
create policy link_update on app.links for update to nordstyr_user
  using (tenant_id = app.current_tenant()
         and app.link_item_visible(from_module, from_id) and app.link_item_visible(to_module, to_id))
  with check (tenant_id = app.current_tenant());
-- Verwijderen: alleen de voorsteller, zolang het een voorstel is. Daarna intrekken (retired).
create policy link_delete on app.links for delete to nordstyr_user
  using (tenant_id = app.current_tenant() and status = 'proposed' and proposed_by = app.current_user_id());
grant select, insert, update, delete on app.links to nordstyr_user;

-- ---------------------------------------------------------------------------
-- Hooks van gov_library (kennisbank).
create function gov_library.link_visible(p_ids uuid[]) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select n.id from gov_library.nodes n
  where n.tenant_id = app.current_tenant() and n.id = any(p_ids) and gov_library.can(n.id, 'read')
$$;
create function gov_library.link_owns(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select gov_library.can(p_id, 'own')
$$;
create function gov_library.link_hidden() returns bigint
language sql stable security definer set search_path = '' as $$
  select count(*) from gov_library.nodes n
  where n.tenant_id = app.current_tenant() and app.current_user_id() is not null and not gov_library.can(n.id, 'read')
$$;
revoke all on function gov_library.link_visible(uuid[]), gov_library.link_owns(uuid), gov_library.link_hidden() from public;
grant execute on function gov_library.link_visible(uuid[]), gov_library.link_owns(uuid), gov_library.link_hidden() to nordstyr_user;

-- Hooks van ref_data (richtlijnen & bronnen): iedereen in de tenant ziet onderwerpen; eigenaar = onderwerp/kast.
create function ref_data.link_visible(p_ids uuid[]) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select i.id from ref_data.items i
  where i.tenant_id = app.current_tenant() and app.current_user_id() is not null and i.id = any(p_ids)
$$;
create function ref_data.link_owns(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select ref_data.owns_item(p_id)
$$;
create function ref_data.link_hidden() returns bigint
language sql stable set search_path = '' as $$ select 0::bigint $$;
revoke all on function ref_data.link_visible(uuid[]), ref_data.link_owns(uuid), ref_data.link_hidden() from public;
grant execute on function ref_data.link_visible(uuid[]), ref_data.link_owns(uuid), ref_data.link_hidden() to nordstyr_user;

-- Opruimen: item weg = verbanden weg (geen FK mogelijk; module ruimt zelf op, ook wat de gebruiker niet ziet).
create function app.links_forget(p_tenant uuid, p_id uuid) returns void
language sql security definer set search_path = '' as $$
  delete from app.links l where l.tenant_id = p_tenant and (l.from_id = p_id or l.to_id = p_id)
$$;
revoke all on function app.links_forget(uuid, uuid) from public;

create function gov_library.nodes_forget_links() returns trigger
language plpgsql security definer set search_path = '' as $$
begin perform app.links_forget(old.tenant_id, old.id); return old; end $$;
create trigger forget_links after delete on gov_library.nodes
  for each row execute function gov_library.nodes_forget_links();

create function ref_data.items_forget_links() returns trigger
language plpgsql security definer set search_path = '' as $$
begin perform app.links_forget(old.tenant_id, old.id); return old; end $$;
create trigger forget_links after delete on ref_data.items
  for each row execute function ref_data.items_forget_links();
