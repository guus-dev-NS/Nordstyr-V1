-- Referentiedata als eigen module 'ref_data' (besluit Guus 10 dec 2026). Bedrijfsbrede kennis (HR, legal, compliance,
-- merk/huisstijl) staat los van de bibliotheekladder en van welke governance-module een klant heeft.
--   cabinets       referentiekast: beheerder (access.manage) maakt hem aan en wijst een eigenaar aan.
--   items          onderwerp in een kast; eigen eigenaar of die van de kast.
--   item_versions  versies met voorstel en goedkeuring, zoals de bibliotheek; alleen de eigenaar publiceert.
--   sources        bron in een ander systeem (PIM, DAM, HR). Adapter per soort = connectormodule; nu alleen 'link'.
--                  Live ophalen volgt in fase 2 achter dezelfde adapter, zonder schemawijziging.
-- Lezen: iedereen in de tenant leest gepubliceerde referentiedata (organisatiebreed). AI leest alleen via de API.
-- Vervangt de organisatiebrede kasten (org_wide) in de bibliotheek: die verhuizen hierheen en verdwijnen uit de ladder.

alter table app.modules drop constraint modules_kind_check;
alter table app.modules add constraint modules_kind_check check (kind in ('governance', 'identity', 'connector', 'reference'));
insert into app.modules (code, kind, name, schema_name, is_default) values
  ('ref_data', 'reference', 'Referentiedata (HR, legal, compliance, merk)', 'ref_data', true);
insert into app.tenant_modules (tenant_id, module_code, module_kind)
select t.id, 'ref_data', 'reference' from app.tenants t on conflict do nothing;

create schema ref_data;
revoke all on schema ref_data from public;
grant usage on schema ref_data to nordstyr_user;

create table ref_data.cabinets (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references app.tenants (id) on delete cascade,
  name           text not null check (length(trim(name)) between 1 and 200),
  category       text not null default 'other' check (category in ('hr', 'legal', 'compliance', 'brand', 'other')),
  description    text check (char_length(description) <= 2000),
  owner_user_id  uuid not null,
  created_at     timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name),
  foreign key (tenant_id, owner_user_id) references app.users (tenant_id, id)
);

create table ref_data.items (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null,
  cabinet_id     uuid not null,
  title          text not null check (length(trim(title)) between 1 and 200),
  owner_user_id  uuid,   -- leeg = eigenaar van de kast
  created_at     timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, cabinet_id, title),
  foreign key (tenant_id, cabinet_id) references ref_data.cabinets (tenant_id, id) on delete cascade,
  foreign key (tenant_id, owner_user_id) references app.users (tenant_id, id)
);
create index on ref_data.items (tenant_id, cabinet_id);

create table ref_data.item_versions (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null,
  item_id      uuid not null,
  version      int  not null check (version > 0),
  status       text not null default 'draft' check (status in ('draft', 'proposed', 'published', 'superseded', 'rejected')),
  content      jsonb not null default '{}'::jsonb,
  note         text check (char_length(note) <= 2000),
  review_note  text check (char_length(review_note) <= 2000),
  created_by   uuid not null,
  created_at   timestamptz not null default now(),
  reviewed_at  timestamptz,
  reviewed_by  uuid,
  unique (tenant_id, id),
  unique (tenant_id, item_id, version),
  foreign key (tenant_id, item_id) references ref_data.items (tenant_id, id) on delete cascade,
  foreign key (tenant_id, created_by) references app.users (tenant_id, id),
  foreign key (tenant_id, reviewed_by) references app.users (tenant_id, id)
);
create unique index item_versions_one_published on ref_data.item_versions (tenant_id, item_id) where status = 'published';
create index on ref_data.item_versions (tenant_id, status);

create table ref_data.sources (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  item_id     uuid not null,
  adapter     text not null check (adapter ~ '^[a-z_]{1,40}$'),
  system      text not null check (length(system) between 1 and 100),   -- bijv. Akeneo, Bynder, AFAS
  label       text not null check (length(label) between 1 and 200),
  ref         text not null check (length(ref) between 1 and 2000),     -- URL of id in het bronsysteem
  created_by  uuid not null,
  created_at  timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, item_id) references ref_data.items (tenant_id, id) on delete cascade,
  foreign key (tenant_id, created_by) references app.users (tenant_id, id)
);
create index on ref_data.sources (tenant_id, item_id);

-- ---------------------------------------------------------------------------
-- Eigenaarschap (security definer: geen RLS-lus, en snel in policies)
-- ---------------------------------------------------------------------------
create function ref_data.owns_cabinet(p_cabinet uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from ref_data.cabinets c where c.id = p_cabinet
    and c.tenant_id = app.current_tenant() and c.owner_user_id = app.current_user_id())
$$;
create function ref_data.owns_item(p_item uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from ref_data.items i join ref_data.cabinets c on c.id = i.cabinet_id
    where i.id = p_item and i.tenant_id = app.current_tenant()
      and coalesce(i.owner_user_id, c.owner_user_id) = app.current_user_id())
$$;
revoke all on function ref_data.owns_cabinet(uuid), ref_data.owns_item(uuid) from public;
grant execute on function ref_data.owns_cabinet(uuid), ref_data.owns_item(uuid) to nordstyr_user;

-- Volgend versienummer: lezers zien niet alle versies, dus tellen buiten RLS (alleen het nummer lekt niets).
create function ref_data.next_version(p_item uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(max(v.version), 0) + 1 from ref_data.item_versions v
  where v.item_id = p_item and v.tenant_id = app.current_tenant()
$$;
revoke all on function ref_data.next_version(uuid) from public;
grant execute on function ref_data.next_version(uuid) to nordstyr_user;

-- Modulecontract: rechten hangen niet af van rollen of afdelingen, dus niets te herberekenen.
create function ref_data.on_access_change(p_tenant uuid) returns void
language sql security definer set search_path = '' as $$ select $$;
revoke all on function ref_data.on_access_change(uuid) from public;

-- Versies: identiteit vast; gepubliceerd onveranderlijk (alleen -> superseded); superseded/rejected definitief.
create function ref_data.versions_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.item_id <> old.item_id or new.version <> old.version or new.tenant_id <> old.tenant_id
     or new.created_by <> old.created_by or new.created_at <> old.created_at then
    raise exception 'version identity is immutable' using errcode = '23514';
  end if;
  if old.status in ('superseded', 'rejected') then
    raise exception 'superseded or rejected version is final' using errcode = '23514';
  end if;
  if old.status = 'published' and (new.content <> old.content or new.status not in ('published', 'superseded')) then
    raise exception 'published version is immutable; create a new version' using errcode = '23514';
  end if;
  if new.status = 'rejected' and old.status <> 'proposed' then
    raise exception 'only a proposal can be rejected' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger versions_immutable before update on ref_data.item_versions
  for each row execute function ref_data.versions_immutable();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
do $$
declare tbl text;
begin
  foreach tbl in array array['cabinets', 'items', 'item_versions', 'sources'] loop
    execute format('alter table ref_data.%I enable row level security', tbl);
    execute format('alter table ref_data.%I force row level security', tbl);
    execute format('create trigger audit after insert or update or delete on ref_data.%I
                    for each row execute function app.audit_row()', tbl);
  end loop;
end $$;

-- Kasten: iedereen leest; alleen access.manage maakt, wijzigt en verwijdert (Instellingen > Referentiedata).
create policy cabinet_read on ref_data.cabinets for select to nordstyr_user
  using (tenant_id = app.current_tenant());
create policy cabinet_write on ref_data.cabinets for all to nordstyr_user
  using (tenant_id = app.current_tenant() and app.has_permission('access.manage'))
  with check (tenant_id = app.current_tenant() and app.has_permission('access.manage'));

-- Onderwerpen: iedereen leest; eigenaar van de kast of access.manage beheert.
create policy item_read on ref_data.items for select to nordstyr_user
  using (tenant_id = app.current_tenant());
create policy item_write on ref_data.items for all to nordstyr_user
  using (tenant_id = app.current_tenant() and (ref_data.owns_cabinet(cabinet_id) or app.has_permission('access.manage')))
  with check (tenant_id = app.current_tenant() and (ref_data.owns_cabinet(cabinet_id) or app.has_permission('access.manage')));

-- Versies: gepubliceerd = iedereen; concepten en voorstellen alleen de maker en de eigenaar.
-- Iedereen mag een voorstel indienen; alleen de eigenaar publiceert of wijst af. Verwijderen kan niet.
create policy version_read on ref_data.item_versions for select to nordstyr_user
  using (tenant_id = app.current_tenant() and (
    status = 'published' or created_by = app.current_user_id() or ref_data.owns_item(item_id)));
create policy version_insert on ref_data.item_versions for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and created_by = app.current_user_id() and (
    status in ('draft', 'proposed') or ref_data.owns_item(item_id)));
create policy version_update on ref_data.item_versions for update to nordstyr_user
  using (tenant_id = app.current_tenant() and (
    (status in ('draft', 'proposed') and created_by = app.current_user_id()) or ref_data.owns_item(item_id)))
  with check (tenant_id = app.current_tenant() and (
    (status in ('draft', 'proposed') and created_by = app.current_user_id()) or ref_data.owns_item(item_id)));

-- Bronnen: iedereen leest de verwijzing; alleen de eigenaar van het onderwerp legt vast of haalt weg.
create policy source_read on ref_data.sources for select to nordstyr_user
  using (tenant_id = app.current_tenant());
create policy source_insert on ref_data.sources for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and created_by = app.current_user_id() and ref_data.owns_item(item_id));
create policy source_delete on ref_data.sources for delete to nordstyr_user
  using (tenant_id = app.current_tenant() and ref_data.owns_item(item_id));

grant select, insert, update, delete on ref_data.cabinets, ref_data.items, ref_data.sources to nordstyr_user;
grant select, insert, update on ref_data.item_versions to nordstyr_user;

-- ---------------------------------------------------------------------------
-- Organisatiebrede kasten uit de bibliotheek overzetten: kast -> referentiekast, alles eronder -> onderwerp
-- (titel met pad), gepubliceerde inhoud -> versie 1, bronverwijzingen mee. Daarna uit de bibliotheek.
-- ---------------------------------------------------------------------------
insert into ref_data.cabinets (id, tenant_id, name, owner_user_id)
select n.id, n.tenant_id, left(n.title, 200), n.owner_user_id
from gov_library.nodes n where n.org_wide and n.owner_user_id is not null
on conflict do nothing;

create temporary table ref_move as
with recursive t as (
  select n.id as cabinet_id, n.id, ''::text as path, n.owner_user_id, n.tenant_id
  from gov_library.nodes n join ref_data.cabinets c on c.id = n.id
  union all
  select t.cabinet_id, n.id, ltrim(t.path || ' / ' || n.title, ' /'), n.owner_user_id, n.tenant_id
  from gov_library.nodes n join t on n.parent_id = t.id
)
select * from t;

insert into ref_data.items (id, tenant_id, cabinet_id, title, owner_user_id)
select m.id, m.tenant_id, m.cabinet_id, left(case when m.path = '' then c.name else m.path end, 200), m.owner_user_id
from ref_move m join ref_data.cabinets c on c.id = m.cabinet_id
where exists (select 1 from gov_library.node_versions v where v.node_id = m.id and v.status = 'published')
   or exists (select 1 from gov_library.node_sources s where s.node_id = m.id)
on conflict do nothing;

insert into ref_data.item_versions (tenant_id, item_id, version, status, content, created_by, reviewed_at, reviewed_by)
select v.tenant_id, v.node_id, 1, 'published', v.content, coalesce(v.created_by, i.owner_user_id, c.owner_user_id),
       v.reviewed_at, v.reviewed_by
from gov_library.node_versions v
join ref_data.items i on i.id = v.node_id join ref_data.cabinets c on c.id = i.cabinet_id
where v.status = 'published';

insert into ref_data.sources (tenant_id, item_id, adapter, system, label, ref, created_by, created_at)
select s.tenant_id, s.node_id, s.adapter, s.system, s.label, s.ref,
       coalesce(s.created_by, i.owner_user_id, c.owner_user_id), s.created_at
from gov_library.node_sources s
join ref_data.items i on i.id = s.node_id join ref_data.cabinets c on c.id = i.cabinet_id;

drop table ref_move;
delete from gov_library.nodes where org_wide;

-- ---------------------------------------------------------------------------
-- org_wide uit de bibliotheek: guard, policy, ladder-uitzondering en rechtenberekening zonder organisatiebreed.
-- ---------------------------------------------------------------------------
drop trigger org_wide_guard on gov_library.nodes;
drop function gov_library.org_wide_guard();

drop policy node_insert on gov_library.nodes;
create policy node_insert on gov_library.nodes for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and owner_user_id = app.current_user_id() and (
    (parent_id is null and app.has_permission('node.own', department_id))
    or (parent_id is not null and gov_library.can(parent_id, 'own'))));

drop trigger ladder on gov_library.nodes;
create or replace function gov_library.ladder_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_pos int := gov_library.level_pos(new.level_type_id);
  v_ppos int;
  v_names text[];
begin
  if tg_op = 'UPDATE' and new.parent_id is not distinct from old.parent_id and new.level_type_id = old.level_type_id then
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
revoke execute on function gov_library.ladder_check() from public;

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

alter table gov_library.nodes drop constraint org_wide_is_top;
alter table gov_library.nodes drop column org_wide;
create trigger ladder before insert or update of parent_id, level_type_id on gov_library.nodes
  for each row execute function gov_library.ladder_check();

select gov_library.recompute_access(id) from app.tenants;
