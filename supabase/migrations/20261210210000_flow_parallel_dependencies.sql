-- Procesvolgorde stap 2 van 5 (besluiten Guus 10 dec 2026): tegelijk starten en "pas na"-afhankelijkheden.
--   nodes.flow_parallel  true = start tegelijk met de vorige taak/stap; de volgende wacht tot de hele groep klaar is.
--                        Alleen op laag Taak en Stap. Bij de eerste in de lijst heeft het geen betekenis (genegeerd).
--   gov_library.flow_dependencies  node_id kan pas na after_id; over processen en afdelingen heen binnen de tenant,
--                        zonder kringen. Wie een van beide niet ziet, ziet de afhankelijkheid niet (404-regel).
-- Rechten en audit als stap 1: wijzigen = gov_library.can_edit_flow(node_id), direct, met audit-trail.

-- ---------------------------------------------------------------------------
-- 1. Tegelijk
-- ---------------------------------------------------------------------------
alter table gov_library.nodes add column flow_parallel boolean not null default false;

create or replace function gov_library.flow_node_defaults() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.sort_key is null or (tg_op = 'UPDATE' and new.parent_id is distinct from old.parent_id and new.sort_key = old.sort_key) then
    perform pg_advisory_xact_lock(hashtext('flow:' || new.tenant_id::text || '/' || coalesce(new.parent_id::text, '')));
    new.sort_key := gov_library.key_between((select max(sort_key) from gov_library.nodes
      where tenant_id = new.tenant_id and parent_id is not distinct from new.parent_id and id <> new.id), null);
  end if;
  if (new.flow_kind <> 'task' or new.flow_lane <> 'main') and gov_library.level_pos(new.level_type_id) not in (4, 5) then
    raise exception 'Beslispunten en zijtakken horen bij taken en stappen.' using errcode = '23514', hint = 'user';
  end if;
  if new.flow_parallel and gov_library.level_pos(new.level_type_id) not in (4, 5) then
    raise exception 'Tegelijk starten hoort bij taken en stappen.' using errcode = '23514', hint = 'user';
  end if;
  return new;
end $$;

-- set_flow met tegelijk (p_parallel null = ongewijzigd). De oude vorm blijft als doorgeefluik, zodat de API van
-- stap 1 blijft werken tot de nieuwe Edge Function live staat.
create function gov_library.set_flow(p_node uuid, p_move boolean, p_after uuid, p_kind text, p_lane text, p_parallel boolean)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  n gov_library.nodes;
  lo text;
  hi text;
begin
  select * into n from gov_library.nodes where id = p_node and tenant_id = app.current_tenant();
  if not found or not gov_library.can_edit_flow(p_node) then
    return false;
  end if;
  if p_move then
    perform pg_advisory_xact_lock(hashtext('flow:' || n.tenant_id::text || '/' || coalesce(n.parent_id::text, '')));
    if p_after is not null then
      select a.sort_key into lo from gov_library.nodes a
        where a.id = p_after and a.id <> n.id and a.tenant_id = n.tenant_id and a.parent_id is not distinct from n.parent_id
          and (gov_library.can(a.id, 'read') or gov_library.can(a.id, 'own'));
      if lo is null then
        return false;
      end if;
    end if;
    select min(s.sort_key) into hi from gov_library.nodes s
      where s.tenant_id = n.tenant_id and s.parent_id is not distinct from n.parent_id and s.id <> n.id
        and (lo is null or s.sort_key > lo);
    if (lo is not null and n.sort_key > lo and (hi is null or n.sort_key < hi)) or (lo is null and n.sort_key < hi) then
      null;   -- staat al op die plek
    else
      update gov_library.nodes set sort_key = gov_library.key_between(lo, hi) where id = n.id;
    end if;
  end if;
  if p_kind is not null or p_lane is not null or p_parallel is not null then
    update gov_library.nodes
      set flow_kind = coalesce(p_kind, flow_kind), flow_lane = coalesce(p_lane, flow_lane), flow_parallel = coalesce(p_parallel, flow_parallel)
      where id = n.id and (flow_kind, flow_lane, flow_parallel)
        is distinct from (coalesce(p_kind, flow_kind), coalesce(p_lane, flow_lane), coalesce(p_parallel, flow_parallel));
  end if;
  return true;
end $$;

create or replace function gov_library.set_flow(p_node uuid, p_move boolean, p_after uuid, p_kind text, p_lane text) returns boolean
language sql security definer set search_path = '' as $$
  select gov_library.set_flow(p_node, p_move, p_after, p_kind, p_lane, null::boolean)
$$;

-- ---------------------------------------------------------------------------
-- 2. Pas na
-- ---------------------------------------------------------------------------
create table gov_library.flow_dependencies (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null,
  node_id    uuid not null,   -- kan pas na ...
  after_id   uuid not null,   -- ... dit onderdeel
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, node_id, after_id),
  foreign key (tenant_id, node_id)  references gov_library.nodes (tenant_id, id) on delete cascade,
  foreign key (tenant_id, after_id) references gov_library.nodes (tenant_id, id) on delete cascade,
  check (node_id <> after_id)
);
create index on gov_library.flow_dependencies (tenant_id, after_id);
alter table gov_library.flow_dependencies enable row level security;
alter table gov_library.flow_dependencies force row level security;
create trigger audit after insert or update or delete on gov_library.flow_dependencies
  for each row execute function app.audit_row();

-- Alleen Proces, Taak en Stap; geen kring (ook niet via onzichtbare afhankelijkheden: definer ziet alles).
create function gov_library.flow_dependency_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from gov_library.nodes x where x.id in (new.node_id, new.after_id) and x.tenant_id = new.tenant_id
      and gov_library.level_pos(x.level_type_id) not in (3, 4, 5)) then
    raise exception 'Afhankelijkheden horen bij processen, taken en stappen.' using errcode = '23514', hint = 'user';
  end if;
  perform pg_advisory_xact_lock(hashtext('dep:' || new.tenant_id::text));
  if exists (
    with recursive up(id) as (
      select new.after_id
      union
      select d.after_id from gov_library.flow_dependencies d join up on d.node_id = up.id
        where d.tenant_id = new.tenant_id and d.id <> new.id)
    select 1 from up where id = new.node_id) then
    raise exception 'Deze afhankelijkheid maakt een kring: het ene wacht dan op het andere en andersom.' using errcode = '23514', hint = 'user';
  end if;
  return new;
end $$;
create trigger dependency_check before insert or update on gov_library.flow_dependencies
  for each row execute function gov_library.flow_dependency_check();

-- Zien: beide kanten zichtbaar. Maken/verwijderen: recht op de volgorde van node_id en zicht op after_id.
-- Geen policy 'for all', zodat schrijfrecht geen afhankelijkheid op een onzichtbaar onderdeel laat zien.
create policy dep_read on gov_library.flow_dependencies for select to nordstyr_user
  using (tenant_id = app.current_tenant()
    and (gov_library.can(node_id, 'read') or gov_library.can(node_id, 'own'))
    and (gov_library.can(after_id, 'read') or gov_library.can(after_id, 'own')));
create policy dep_insert on gov_library.flow_dependencies for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and gov_library.can_edit_flow(node_id)
    and (gov_library.can(after_id, 'read') or gov_library.can(after_id, 'own')));
create policy dep_delete on gov_library.flow_dependencies for delete to nordstyr_user
  using (tenant_id = app.current_tenant() and gov_library.can_edit_flow(node_id));
grant select, insert, delete on gov_library.flow_dependencies to nordstyr_user;

revoke execute on function gov_library.set_flow(uuid, boolean, uuid, text, text, boolean),
  gov_library.flow_dependency_check() from public;
grant execute on function gov_library.set_flow(uuid, boolean, uuid, text, text, boolean) to nordstyr_user;
