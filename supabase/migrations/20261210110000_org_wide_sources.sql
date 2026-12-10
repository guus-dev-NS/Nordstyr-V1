-- Organisatiebrede referentiekennis (besluit Guus 10 dec 2026): HR, legal, compliance, marketing, brand.
-- 1. Een kast kan organisatiebreed zijn: hangt aan geen afdeling, iedereen met een leesrecht leest mee,
--    elk onderwerp (boek) heeft een eigen eigenaar. Aanzetten of uitzetten: alleen access.manage.
-- 2. Externe bronnen: een knoop verwijst naar een bron (PIM, DAM, brandbank, later HR/legal) zonder de
--    inhoud op te slaan. Adapter per soort bron = connectormodule (nu 'src_link': alleen een verwijzing).

alter table gov_library.nodes add column org_wide boolean not null default false;
alter table gov_library.nodes add constraint org_wide_is_top check (not org_wide or parent_id is null);

create function gov_library.org_wide_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (tg_op = 'INSERT' and new.org_wide) or (tg_op = 'UPDATE' and new.org_wide is distinct from old.org_wide) then
    if app.current_tenant() is not null and not app.has_permission('access.manage') then
      raise exception 'new row violates row-level security policy: org_wide requires access.manage' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger org_wide_guard before insert or update on gov_library.nodes
  for each row execute function gov_library.org_wide_guard();

-- Aanmaken: een organisatiebrede kast hangt aan geen afdeling; daarvoor is access.manage nodig.
drop policy node_insert on gov_library.nodes;
create policy node_insert on gov_library.nodes for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and owner_user_id = app.current_user_id() and (
    (parent_id is null and not org_wide and app.has_permission('node.own', department_id))
    or (parent_id is null and org_wide and department_id is null and app.has_permission('access.manage'))
    or (parent_id is not null and gov_library.can(parent_id, 'own'))));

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
    select n.id, n.department_id as dept, l.rank as lrank, n.visible_upward as vu, array[n.id] as path, n.org_wide as ow
    from gov_library.nodes n left join app.org_levels l on l.id = n.org_level_id
    where n.tenant_id = p_tenant and n.parent_id is null
    union all
    select c.id, coalesce(c.department_id, t.dept), coalesce(l.rank, t.lrank), c.visible_upward and t.vu,
           case when c.inherit then t.path || c.id else array[c.id] end, c.inherit and t.ow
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
  -- Organisatiebreed (HR, legal, compliance, brand): iedereen met een leesrecht in de bibliotheek leest mee,
  -- los van afdeling; een niveau op de knoop of inherit=false begrenst dat weer.
  via_org as (
    select m.user_id, t.id as node_id, 1 as plevel
    from max_role m join tree t on t.ow and t.lrank is null
  ),
  combined as (
    select user_id, node_id, plevel from via_role
    union all
    select user_id, node_id, plevel from via_org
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

-- Externe bronnen bij een knoop (alleen de verwijzing, nooit de inhoud).
create table gov_library.node_sources (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  node_id     uuid not null,
  adapter     text not null check (adapter ~ '^[a-z_]{1,40}$'),
  system      text not null check (length(system) between 1 and 100),   -- bijv. Akeneo, Bynder, brandbank
  label       text not null check (length(label) between 1 and 200),
  ref         text not null check (length(ref) between 1 and 2000),     -- URL of id in het bronsysteem
  created_by  uuid,
  created_at  timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, node_id) references gov_library.nodes (tenant_id, id) on delete cascade,
  foreign key (tenant_id, created_by) references app.users (tenant_id, id)
);
create index on gov_library.node_sources (tenant_id, node_id);
alter table gov_library.node_sources enable row level security;
alter table gov_library.node_sources force row level security;
create policy source_read on gov_library.node_sources for select to nordstyr_user
  using (tenant_id = app.current_tenant() and gov_library.can(node_id, 'read'));
create policy source_write on gov_library.node_sources for all to nordstyr_user
  using (tenant_id = app.current_tenant() and gov_library.can(node_id, 'own'))
  with check (tenant_id = app.current_tenant() and gov_library.can(node_id, 'own')
    and created_by = app.current_user_id());
create trigger audit after insert or update or delete on gov_library.node_sources
  for each row execute function app.audit_row();
grant select, insert, update, delete on gov_library.node_sources to nordstyr_user;

-- Eerste bronadapter: verwijzing (link). Echte systeemkoppelingen (PIM, DAM, HR) volgen in fase 2 als eigen module.
insert into app.modules (code, kind, name, schema_name, is_default) values
  ('src_link', 'connector', 'Externe bron: verwijzing (link)', null, true);
insert into app.tenant_modules (tenant_id, module_code, module_kind)
select t.id, 'src_link', 'connector' from app.tenants t on conflict do nothing;

select gov_library.recompute_access(id) from app.tenants;
