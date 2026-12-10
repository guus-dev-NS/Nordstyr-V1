-- Procesvolgorde en beslispunten (ontwerp "Ontwerp procesvolgorde en flowchart", besluiten Guus 10 dec 2026), stap 1 van 5.
-- De volgorde is de bron; het schema wordt eruit afgeleid en nergens opgeslagen (geen x/y, geen losse pijlen).
--   nodes.sort_key   fractionele index (tekst, collatie C) voor alle broers en zussen, op elke laag
--   nodes.flow_kind  task | decision   (alleen laag Taak en Stap)
--   nodes.flow_lane  main | side       (alleen laag Taak en Stap; side = zijtak direct onder een beslispunt)
--   gov_library.flow_branches  takken van een beslispunt: next (doorgaan), node (naar een broer/zus), end (einde + label)
-- Wijzigen van volgorde, soort, baan en takken: wie 'own' heeft op de ouder (taken: het Proces), direct, zonder
-- goedkeuring, altijd met audit-trail. Klaar voor AI wordt afgeleid uit versies (gepubliceerd / voorstel / niets).
-- Stap 2 (flow_parallel, flow_dependencies) komt erbij als extra kolom en tabel; hier verandert dan niets.

-- ---------------------------------------------------------------------------
-- 1. Fractionele index: sleutel strikt tussen a en b (null/'' = begin, null = eind). Cijfers 0-9a-z, collatie C.
--    Sleutels eindigen nooit op '0', zodat er altijd ruimte ertussen blijft.
-- ---------------------------------------------------------------------------
create function gov_library.key_between(a text, b text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  d constant text := '0123456789abcdefghijklmnopqrstuvwxyz';
  n int := 0;
  da int;
  db int;
begin
  a := coalesce(a, '');
  if b is not null and (a collate "C") >= (b collate "C") then
    raise exception 'key_between: % >= %', a, b;
  end if;
  if b is not null then
    while n < length(b) and coalesce(nullif(substr(a, n + 1, 1), ''), '0') = substr(b, n + 1, 1) loop
      n := n + 1;
    end loop;
    if n > 0 then
      return substr(b, 1, n) || gov_library.key_between(substr(a, n + 1), substr(b, n + 1));
    end if;
  end if;
  da := case when a = '' then 0 else strpos(d, substr(a, 1, 1)) - 1 end;
  db := case when b is null then 36 else strpos(d, substr(b, 1, 1)) - 1 end;
  if db - da > 1 then
    return substr(d, (da + db) / 2 + 1, 1);
  end if;
  if b is not null and length(b) > 1 then
    return substr(b, 1, 1);
  end if;
  return substr(d, da + 1, 1) || gov_library.key_between(substr(a, 2), null);
end $$;

-- ---------------------------------------------------------------------------
-- 2. Rechten opnieuw berekenen alleen als een kolom verandert die zicht bepaalt (niet bij volgorde/soort/titel).
-- ---------------------------------------------------------------------------
create function gov_library.nodes_recompute_upd() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  for t in
    select distinct n.tenant_id from new_rows n join old_rows o on o.id = n.id
    where (n.tenant_id, n.parent_id, n.owner_user_id, n.department_id, n.org_level_id, n.inherit, n.visible_upward)
      is distinct from (o.tenant_id, o.parent_id, o.owner_user_id, o.department_id, o.org_level_id, o.inherit, o.visible_upward)
  loop
    perform gov_library.recompute_access(t);
  end loop;
  return null;
end $$;
drop trigger recompute_upd on gov_library.nodes;
create trigger recompute_upd after update on gov_library.nodes
  referencing old table as old_rows new table as new_rows
  for each statement execute function gov_library.nodes_recompute_upd();

-- ---------------------------------------------------------------------------
-- 3. Kolommen op knopen + bestaande data: volgorde = huidige weergave (laag, dan titel).
-- ---------------------------------------------------------------------------
alter table gov_library.nodes
  add column sort_key  text collate "C",
  add column flow_kind text not null default 'task' check (flow_kind in ('task', 'decision')),
  add column flow_lane text not null default 'main' check (flow_lane in ('main', 'side'));

do $$
declare
  r record;
  prev text;
  grp text := null;
begin
  create temporary table flow_keys (id uuid primary key, k text collate "C") on commit drop;
  for r in
    select n.id, n.tenant_id::text || '/' || coalesce(n.parent_id::text, '') as g
    from gov_library.nodes n join gov_library.level_types l on l.id = n.level_type_id
    order by n.tenant_id, n.parent_id nulls first, l.position, n.title, n.id
  loop
    if grp is distinct from r.g then grp := r.g; prev := null; end if;
    prev := gov_library.key_between(prev, null);
    insert into flow_keys values (r.id, prev);
  end loop;
  update gov_library.nodes n set sort_key = f.k from flow_keys f where f.id = n.id;
end $$;

alter table gov_library.nodes alter column sort_key set not null;
alter table gov_library.nodes add constraint nodes_sort_key_unique unique nulls not distinct (tenant_id, parent_id, sort_key);

-- Nieuwe knoop of verhuisd naar andere ouder zonder eigen sleutel: achteraan. Soort/baan alleen op Taak en Stap.
create function gov_library.flow_node_defaults() returns trigger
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
  return new;
end $$;
create trigger flow_defaults before insert or update on gov_library.nodes
  for each row execute function gov_library.flow_node_defaults();

-- ---------------------------------------------------------------------------
-- 4. Takken van een beslispunt
-- ---------------------------------------------------------------------------
create table gov_library.flow_branches (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  decision_id uuid not null,
  label       text not null check (length(trim(label)) between 1 and 100),          -- bijv. Ja, Nee, ≥ € 5.000
  kind        text not null default 'next' check (kind in ('next', 'node', 'end')),  -- doorgaan, naar onderdeel, einde
  target_id   uuid,
  end_label   text check (end_label is null or length(trim(end_label)) between 1 and 100),  -- bijv. Afgewezen
  sort_key    text collate "C" not null,
  created_at  timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, decision_id, label),
  unique (tenant_id, decision_id, sort_key),
  foreign key (tenant_id, decision_id) references gov_library.nodes (tenant_id, id) on delete cascade,
  foreign key (tenant_id, target_id)   references gov_library.nodes (tenant_id, id),
  check ((kind = 'node') = (target_id is not null)),
  check (kind = 'end' or end_label is null)
);
create index on gov_library.flow_branches (tenant_id, target_id) where target_id is not null;
alter table gov_library.flow_branches enable row level security;
alter table gov_library.flow_branches force row level security;
create trigger audit after insert or update or delete on gov_library.flow_branches
  for each row execute function app.audit_row();

-- Tak: alleen op een beslispunt, doel ligt naast het beslispunt (taken in hetzelfde Proces, stappen in dezelfde Taak).
create function gov_library.flow_branch_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  dec gov_library.nodes;
begin
  select * into dec from gov_library.nodes where id = new.decision_id and tenant_id = new.tenant_id;
  if dec.flow_kind is distinct from 'decision' then
    raise exception 'Takken horen bij een beslispunt.' using errcode = '23514', hint = 'user';
  end if;
  if new.target_id is not null and (new.target_id = dec.id or not exists (select 1 from gov_library.nodes t
      where t.id = new.target_id and t.tenant_id = new.tenant_id and t.parent_id is not distinct from dec.parent_id)) then
    raise exception 'Een tak gaat alleen naar een onderdeel naast dit beslispunt.' using errcode = '23514', hint = 'user';
  end if;
  if new.sort_key is null then
    perform pg_advisory_xact_lock(hashtext('branch:' || new.decision_id::text));
    new.sort_key := gov_library.key_between((select max(sort_key) from gov_library.flow_branches
      where decision_id = new.decision_id and id <> new.id), null);
  end if;
  return new;
end $$;
create trigger branch_check before insert or update on gov_library.flow_branches
  for each row execute function gov_library.flow_branch_check();

-- Doel verdwijnt: tak wordt "doorgaan". Knoop naar andere ouder of geen beslispunt meer: takken vervallen.
create function gov_library.flow_node_cleanup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    update gov_library.flow_branches set kind = 'next', target_id = null where target_id = old.id;
    return old;
  end if;
  if new.parent_id is distinct from old.parent_id then
    delete from gov_library.flow_branches where decision_id = new.id;
    update gov_library.flow_branches set kind = 'next', target_id = null where target_id = new.id;
  elsif new.flow_kind = 'task' and old.flow_kind = 'decision' then
    delete from gov_library.flow_branches where decision_id = new.id;
  end if;
  return new;
end $$;
create trigger flow_cleanup_del before delete on gov_library.nodes
  for each row execute function gov_library.flow_node_cleanup();
create trigger flow_cleanup_upd after update of parent_id, flow_kind on gov_library.nodes
  for each row execute function gov_library.flow_node_cleanup();

-- ---------------------------------------------------------------------------
-- 5. Rechten: zien = lezen op het beslispunt; wijzigen = 'own' op de ouder (bovenaan: op de knoop zelf).
-- ---------------------------------------------------------------------------
create function gov_library.can_edit_flow(p_node uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (gov_library.can(n.id, 'read') or gov_library.can(n.id, 'own'))
      and gov_library.can(coalesce(n.parent_id, n.id), 'own')
    from gov_library.nodes n where n.id = p_node and n.tenant_id = app.current_tenant()), false)
$$;

create policy branch_read on gov_library.flow_branches for select to nordstyr_user
  using (tenant_id = app.current_tenant() and (gov_library.can(decision_id, 'read') or gov_library.can(decision_id, 'own')));
create policy branch_write on gov_library.flow_branches for all to nordstyr_user
  using (tenant_id = app.current_tenant() and gov_library.can_edit_flow(decision_id))
  with check (tenant_id = app.current_tenant() and gov_library.can_edit_flow(decision_id)
    and (target_id is null or gov_library.can(target_id, 'read') or gov_library.can(target_id, 'own')));
grant select, insert, update, delete on gov_library.flow_branches to nordstyr_user;

-- Volgorde, soort en baan van één knoop. Plaatsen na p_after (null = vooraan) als p_move. False = onbekend,
-- onzichtbaar of geen recht (de API maakt er 404 van). Omzeilt RLS op de knoop zelf, zodat 'own' op de ouder
-- volstaat ook als een taak geen overerving heeft; onzichtbare broers en zussen houden hun plek.
create function gov_library.set_flow(p_node uuid, p_move boolean, p_after uuid, p_kind text, p_lane text) returns boolean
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
  if p_kind is not null or p_lane is not null then
    update gov_library.nodes set flow_kind = coalesce(p_kind, flow_kind), flow_lane = coalesce(p_lane, flow_lane)
      where id = n.id and (flow_kind, flow_lane) is distinct from (coalesce(p_kind, flow_kind), coalesce(p_lane, flow_lane));
  end if;
  return true;
end $$;

-- Klaar voor AI: ready (gepubliceerd), waiting (voorstel open), gap (niets). Null als de knoop onzichtbaar is.
create function gov_library.readiness(p_node uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when not (gov_library.can(p_node, 'read') or gov_library.can(p_node, 'contribute') or gov_library.can(p_node, 'own')) then null
    when exists (select 1 from gov_library.node_versions where node_id = p_node and status = 'published') then 'ready'
    when exists (select 1 from gov_library.node_versions where node_id = p_node and status = 'proposed') then 'waiting'
    else 'gap' end
$$;

-- Doel van een tak zoals deze gebruiker hem ziet: het doel zelf, of (onzichtbaar) de eerstvolgende zichtbare
-- broer/zus erna; null = er komt niets zichtbaars meer (einde). De pijl springt over wat onzichtbaar is.
create function gov_library.visible_target(p_target uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from gov_library.nodes t
  join gov_library.nodes s on s.tenant_id = t.tenant_id and s.parent_id is not distinct from t.parent_id and s.sort_key >= t.sort_key
  where t.id = p_target and t.tenant_id = app.current_tenant() and (gov_library.can(s.id, 'read') or gov_library.can(s.id, 'own'))
  order by s.sort_key limit 1
$$;

revoke execute on function gov_library.key_between(text, text), gov_library.nodes_recompute_upd(), gov_library.visible_target(uuid),
  gov_library.flow_node_defaults(), gov_library.flow_branch_check(), gov_library.flow_node_cleanup(),
  gov_library.can_edit_flow(uuid), gov_library.set_flow(uuid, boolean, uuid, text, text), gov_library.readiness(uuid) from public;
grant execute on function gov_library.can_edit_flow(uuid), gov_library.set_flow(uuid, boolean, uuid, text, text),
  gov_library.readiness(uuid), gov_library.visible_target(uuid), gov_library.key_between(text, text) to nordstyr_user;
