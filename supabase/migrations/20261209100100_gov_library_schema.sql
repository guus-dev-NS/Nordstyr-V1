-- Bibliotheek wordt governance-module 'gov_library' met een eigen schema (besluit Guus 6 dec 2026).
-- De kern weet niets van knopen: bij een wijziging in rollen, afdelingen, niveaus, groepen of gebruikers
-- roept app.notify_access_change elke ingeschakelde module aan via <schema>.on_access_change(tenant).
-- Een andere governance-module (ISO, SQEME, ...) levert hetzelfde contract in een eigen schema.

create schema gov_library;
revoke all on schema gov_library from public;
grant usage on schema gov_library to nordstyr_user;

alter table app.level_types      set schema gov_library;
alter table app.nodes            set schema gov_library;
alter table app.node_versions    set schema gov_library;
alter table app.grants           set schema gov_library;
alter table app.effective_access set schema gov_library;

-- Functies verhuizen (OID blijft, dus policies en triggers blijven werken); daarna nieuwe body.
alter function app.can(uuid, text)          set schema gov_library;
alter function app.recompute_access(uuid)   set schema gov_library;
alter function app.nodes_no_cycle()         set schema gov_library;

create or replace function gov_library.nodes_no_cycle() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.parent_id is not null and exists (
    with recursive up as (
      select n.id, n.parent_id from gov_library.nodes n where n.id = new.parent_id
      union all
      select n.id, n.parent_id from gov_library.nodes n join up on n.id = up.parent_id
    )
    select 1 from up where up.id = new.id
  ) then
    raise exception 'node cycle' using errcode = '23514';
  end if;
  return new;
end $$;

-- Ongewijzigde regels (zie 20261203141500_library.sql), alleen nieuwe tabelnamen.
create or replace function gov_library.recompute_access(p_tenant uuid) returns void
language sql security definer set search_path = ''
as $$
  delete from gov_library.effective_access where tenant_id = p_tenant;

  insert into gov_library.effective_access (tenant_id, user_id, node_id, permission)
  with recursive
  dept_closure as (
    select d.id as anc, d.id as dept from app.departments d where d.tenant_id = p_tenant
    union all
    select c.anc, d.id from app.departments d join dept_closure c on d.parent_id = c.dept
    where d.tenant_id = p_tenant
  ),
  tree as (
    select n.id, n.department_id as dept, l.rank as lrank, n.visible_upward as vu, array[n.id] as path
    from gov_library.nodes n left join app.org_levels l on l.id = n.org_level_id
    where n.tenant_id = p_tenant and n.parent_id is null
    union all
    select c.id, coalesce(c.department_id, t.dept), coalesce(l.rank, t.lrank), c.visible_upward and t.vu,
           case when c.inherit then t.path || c.id else array[c.id] end
    from gov_library.nodes c join tree t on c.parent_id = t.id
    left join app.org_levels l on l.id = c.org_level_id
  ),
  assign as (
    select ur.user_id, ur.department_id as adept, l.rank as arank, ur.role_id, rp.scope,
           case rp.permission_code when 'node.read' then 1 when 'node.contribute' then 2 else 3 end as plevel
    from app.user_roles ur
    join app.users u on u.id = ur.user_id and u.status = 'active'
    join app.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
    left join app.org_levels l on l.id = ur.org_level_id
    where ur.tenant_id = p_tenant and rp.permission_code in ('node.read', 'node.contribute', 'node.own')
  ),
  max_role as (
    select user_id, max(plevel) as plevel from assign group by user_id
  ),
  via_role as (
    select a.user_id, t.id as node_id,
           max(case
                 when a.scope = 'organization' or a.adept is null
                   or (a.scope = 'own_department' and t.dept = a.adept)
                   or (a.scope = 'department_tree'
                       and exists (select 1 from dept_closure dc where dc.anc = a.adept and dc.dept = t.dept))
                 then a.plevel
                 else 1
               end) as plevel
    from assign a join tree t on
      (a.scope = 'organization' or a.adept is null
        or (t.dept is not null and a.scope = 'own_department' and t.dept = a.adept)
        or (t.dept is not null and a.scope = 'department_tree'
            and exists (select 1 from dept_closure dc where dc.anc = a.adept and dc.dept = t.dept))
        or (t.dept is not null and a.scope = 'department_tree'
            and exists (select 1 from dept_closure dc where dc.anc = t.dept and dc.dept = a.adept)))
      and (t.lrank is null
        or (a.arank is not null and (a.arank = t.lrank or (t.vu and a.arank < t.lrank))))
    group by a.user_id, t.id
  ),
  subjects as (
    select u.id as user_id, 'user'::text as stype, u.id as sid, null::int as arank
    from app.users u where u.tenant_id = p_tenant and u.status = 'active'
    union all
    select gm.user_id, 'group', gm.group_id, null from app.group_members gm where gm.tenant_id = p_tenant
    union all
    select a.user_id, 'role', a.role_id, null from assign a
    union all
    select ur.user_id, 'department', dc.anc, l.rank
    from app.user_roles ur
    join dept_closure dc on dc.dept = ur.department_id
    left join app.org_levels l on l.id = ur.org_level_id
    where ur.tenant_id = p_tenant
  ),
  via_grant as (
    select s.user_id, t.id as node_id,
           max(case g.permission when 'read' then 1 when 'contribute' then 2 else 3 end) as plevel
    from tree t
    join gov_library.grants g on g.tenant_id = p_tenant and g.node_id = any (t.path)
    join subjects s on s.stype = g.subject_type and s.sid = g.subject_id
      and (g.min_level_rank is null or (s.arank is not null and s.arank <= g.min_level_rank))
    group by s.user_id, t.id
  ),
  via_owner as (
    select n.owner_user_id as user_id, t.id as node_id, 3 as plevel
    from tree t join gov_library.nodes n on n.id = any (t.path) and n.owner_user_id is not null
  ),
  combined as (
    select user_id, node_id, plevel from via_role
    union all
    select g.user_id, g.node_id, least(g.plevel, m.plevel) from via_grant g join max_role m using (user_id)
    union all
    select user_id, node_id, plevel from via_owner
  ),
  best as (
    select c.user_id, c.node_id, max(c.plevel) as plevel
    from combined c join app.users u on u.id = c.user_id and u.status = 'active'
    group by c.user_id, c.node_id
  )
  select p_tenant, b.user_id, b.node_id, p.name
  from best b
  join (values (1, 'read'), (2, 'contribute'), (3, 'own')) as p(lvl, name) on p.lvl <= b.plevel;
$$;

-- Module uit = niets zichtbaar, ook als effective_access nog rijen heeft.
create or replace function gov_library.can(p_node uuid, p_permission text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.module_enabled('gov_library') and exists (
    select 1 from gov_library.effective_access ea
    where ea.tenant_id = app.current_tenant() and ea.user_id = app.current_user_id()
      and ea.node_id = p_node and ea.permission = p_permission)
$$;

-- ---------------------------------------------------------------------------
-- Modulecontract: on_access_change(tenant). De kern roept dit aan; de module bepaalt wat het doet.
-- ---------------------------------------------------------------------------
create function gov_library.on_access_change(p_tenant uuid) returns void
language sql security definer set search_path = ''
as $$ select gov_library.recompute_access(p_tenant) $$;
revoke all on function gov_library.on_access_change(uuid) from public;

create function app.notify_access_change(p_tenant uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare s text;
begin
  for s in
    select m.schema_name from app.tenant_modules tm join app.modules m on m.code = tm.module_code
    where tm.tenant_id = p_tenant and tm.enabled and m.schema_name is not null
      and to_regprocedure(format('%I.on_access_change(uuid)', m.schema_name)) is not null
  loop
    execute format('select %I.on_access_change($1)', s) using p_tenant;
  end loop;
end $$;
revoke all on function app.notify_access_change(uuid) from public;

create or replace function app.trigger_recompute() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare t uuid;
begin
  for t in execute format(
    'select distinct tenant_id from %s',
    case tg_op when 'DELETE' then 'old_rows' else 'new_rows' end)
  loop
    perform app.notify_access_change(t);
  end loop;
  return null;
end $$;

-- Triggers op moduletabellen roepen de module zelf aan, niet de kern.
create function gov_library.trigger_recompute() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare t uuid;
begin
  for t in execute format(
    'select distinct tenant_id from %s',
    case tg_op when 'DELETE' then 'old_rows' else 'new_rows' end)
  loop
    perform gov_library.recompute_access(t);
  end loop;
  return null;
end $$;

do $$
declare tbl text;
begin
  foreach tbl in array array['nodes', 'grants'] loop
    execute format('drop trigger recompute_ins on gov_library.%I', tbl);
    execute format('drop trigger recompute_upd on gov_library.%I', tbl);
    execute format('drop trigger recompute_del on gov_library.%I', tbl);
    execute format('create trigger recompute_ins after insert on gov_library.%I referencing new table as new_rows
                    for each statement execute function gov_library.trigger_recompute()', tbl);
    execute format('create trigger recompute_upd after update on gov_library.%I referencing new table as new_rows
                    for each statement execute function gov_library.trigger_recompute()', tbl);
    execute format('create trigger recompute_del after delete on gov_library.%I referencing old table as old_rows
                    for each statement execute function gov_library.trigger_recompute()', tbl);
  end loop;
end $$;

-- Module aan/uit of nieuwe tenant: rechten opnieuw berekenen.
create function app.tenant_modules_changed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform app.notify_access_change(coalesce(new.tenant_id, old.tenant_id));
  return null;
end $$;
create trigger notify_change after insert or update on app.tenant_modules
  for each row execute function app.tenant_modules_changed();
