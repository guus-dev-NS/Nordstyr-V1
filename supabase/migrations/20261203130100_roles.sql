-- Rollenbouwer: afdelingen (boom), organisatieniveaus, zelf te definiëren rollen,
-- vaste rechtencatalogus, rol-rechten met scope en roltoewijzingen per afdeling en niveau.
-- Besluit Guus 3 dec 2026: zicht loopt standaard via eigen afdeling + sub-afdelingen.

-- ---------------------------------------------------------------------------
-- Rechtencatalogus (vaste lijst uit de code, geen tenant_id, alleen leesbaar)
-- ---------------------------------------------------------------------------
create table app.permissions (
  code          text primary key,
  category      text not null,
  description   text not null
);

insert into app.permissions (code, category, description) values
  ('access.manage',      'beheer',      'Rollen, afdelingen, niveaus en toewijzingen beheren'),
  ('users.manage',       'beheer',      'Gebruikers en groepen beheren'),
  ('tenant.settings',    'beheer',      'Tenantinstellingen beheren'),
  ('connections.manage', 'beheer',      'Koppelingen met bronnen beheren'),
  ('ai_apps.manage',     'beheer',      'AI-toepassingen koppelen en hun scope beheren'),
  ('audit.read',         'beheer',      'Audit trail inzien'),
  ('export.full',        'beheer',      'Volledige export van de tenant maken'),
  ('node.read',          'bibliotheek', 'Goedgekeurde pagina''s lezen'),
  ('node.contribute',    'bibliotheek', 'Voorstellen doen, uploaden, meekijken aanzetten'),
  ('node.own',           'bibliotheek', 'Eigenaar van een laag: pagina''s schrijven en structuur beheren'),
  ('proposal.approve',   'bibliotheek', 'Voorstellen goedkeuren of afwijzen');

-- ---------------------------------------------------------------------------
-- Afdelingen (boom) en organisatieniveaus (rang 1 = hoogst)
-- ---------------------------------------------------------------------------
create table app.departments (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references app.tenants (id) on delete cascade,
  parent_id     uuid,
  name          text not null check (length(trim(name)) > 0),
  external_id   text,                  -- bijv. IdP-groep die op deze afdeling mapt
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, parent_id) references app.departments (tenant_id, id) on delete restrict,
  check (parent_id is distinct from id)
);
create index on app.departments (tenant_id, parent_id);

create table app.org_levels (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references app.tenants (id) on delete cascade,
  name          text not null check (length(trim(name)) > 0),
  rank          int  not null check (rank > 0),
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);

-- Voorkom cycli in de afdelingsboom.
create function app.departments_no_cycle() returns trigger
language plpgsql as $$
begin
  if new.parent_id is not null and exists (
    with recursive up as (
      select d.id, d.parent_id from app.departments d where d.id = new.parent_id
      union all
      select d.id, d.parent_id from app.departments d join up on d.id = up.parent_id
    )
    select 1 from up where up.id = new.id
  ) then
    raise exception 'department cycle' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger no_cycle before insert or update of parent_id on app.departments
  for each row execute function app.departments_no_cycle();

-- Afdeling + alle sub-afdelingen.
create function app.department_subtree(p_department uuid) returns setof uuid
language sql stable security definer set search_path = ''
as $$
  with recursive down as (
    select d.id from app.departments d
    where d.id = p_department and d.tenant_id = app.current_tenant()
    union all
    select d.id from app.departments d join down on d.parent_id = down.id
  )
  select id from down
$$;

-- ---------------------------------------------------------------------------
-- Rollen, rol-rechten, toewijzingen
-- ---------------------------------------------------------------------------
create table app.roles (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references app.tenants (id) on delete cascade,
  name          text not null check (length(trim(name)) > 0),
  description   text,
  is_system     boolean not null default false,   -- startsjabloon: aan te passen, niet te verwijderen
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);

create table app.role_permissions (
  tenant_id       uuid not null,
  role_id         uuid not null,
  permission_code text not null references app.permissions (code),
  scope           text not null default 'department_tree'
                  check (scope in ('own_department', 'department_tree', 'organization')),
  primary key (tenant_id, role_id, permission_code),
  foreign key (tenant_id, role_id) references app.roles (tenant_id, id) on delete cascade
);

create table app.user_roles (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null,
  user_id       uuid not null,
  role_id       uuid not null,
  department_id uuid,                  -- null = organisatiebreed
  org_level_id  uuid,
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, user_id)       references app.users (tenant_id, id)       on delete cascade,
  foreign key (tenant_id, role_id)       references app.roles (tenant_id, id)       on delete cascade,
  foreign key (tenant_id, department_id) references app.departments (tenant_id, id) on delete cascade,
  foreign key (tenant_id, org_level_id)  references app.org_levels (tenant_id, id)  on delete restrict
);
create unique index user_roles_unique on app.user_roles
  (tenant_id, user_id, role_id, coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index on app.user_roles (tenant_id, user_id);

create function app.roles_protect_system() returns trigger
language plpgsql as $$
begin
  if old.is_system then
    raise exception 'system role cannot be deleted' using errcode = '42501';
  end if;
  return old;
end $$;
create trigger protect_system before delete on app.roles
  for each row execute function app.roles_protect_system();

-- ---------------------------------------------------------------------------
-- Rechtencheck. p_department null = organisatiebrede actie (vereist scope organization).
-- ---------------------------------------------------------------------------
create function app.has_permission(p_permission text, p_department uuid default null) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from app.user_roles ur
    join app.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
    where ur.tenant_id = app.current_tenant()
      and ur.user_id   = app.current_user_id()
      and rp.permission_code = p_permission
      and (
        rp.scope = 'organization'
        or (p_department is not null and ur.department_id is null)
        or (p_department is not null and rp.scope = 'own_department'  and ur.department_id = p_department)
        or (p_department is not null and rp.scope = 'department_tree'
            and p_department in (select app.department_subtree(ur.department_id)))
      )
  )
$$;

-- ---------------------------------------------------------------------------
-- Audit, RLS, policies
-- ---------------------------------------------------------------------------
create trigger audit after insert or update or delete on app.departments
  for each row execute function app.audit_row();
create trigger audit after insert or update or delete on app.org_levels
  for each row execute function app.audit_row();
create trigger audit after insert or update or delete on app.roles
  for each row execute function app.audit_row();
create trigger audit after insert or update or delete on app.role_permissions
  for each row execute function app.audit_row();
create trigger audit after insert or update or delete on app.user_roles
  for each row execute function app.audit_row();

alter table app.permissions      enable row level security;
alter table app.permissions      force  row level security;
alter table app.departments      enable row level security;
alter table app.departments      force  row level security;
alter table app.org_levels       enable row level security;
alter table app.org_levels       force  row level security;
alter table app.roles            enable row level security;
alter table app.roles            force  row level security;
alter table app.role_permissions enable row level security;
alter table app.role_permissions force  row level security;
alter table app.user_roles       enable row level security;
alter table app.user_roles       force  row level security;

create policy catalogue_read on app.permissions for select to nordstyr_user using (true);

-- Lezen: iedereen binnen de tenant (nodig om toewijzingen te tonen). Schrijven: access.manage
-- organisatiebreed. Gedelegeerd beheer per afdeling volgt later (risico op escalatie van rechten).
do $$
declare t text;
begin
  foreach t in array array['departments', 'org_levels', 'roles', 'role_permissions', 'user_roles'] loop
    execute format('create policy tenant_read on app.%I for select to nordstyr_user using (tenant_id = app.current_tenant())', t);
    execute format('create policy manage_insert on app.%I for insert to nordstyr_user with check (tenant_id = app.current_tenant() and app.has_permission(''access.manage''))', t);
    execute format('create policy manage_update on app.%I for update to nordstyr_user using (tenant_id = app.current_tenant() and app.has_permission(''access.manage'')) with check (tenant_id = app.current_tenant() and app.has_permission(''access.manage''))', t);
    execute format('create policy manage_delete on app.%I for delete to nordstyr_user using (tenant_id = app.current_tenant() and app.has_permission(''access.manage''))', t);
  end loop;
  foreach t in array array['users', 'groups', 'group_members'] loop
    execute format('create policy manage_insert on app.%I for insert to nordstyr_user with check (tenant_id = app.current_tenant() and app.has_permission(''users.manage''))', t);
    execute format('create policy manage_update on app.%I for update to nordstyr_user using (tenant_id = app.current_tenant() and app.has_permission(''users.manage'')) with check (tenant_id = app.current_tenant() and app.has_permission(''users.manage''))', t);
    execute format('create policy manage_delete on app.%I for delete to nordstyr_user using (tenant_id = app.current_tenant() and app.has_permission(''users.manage''))', t);
  end loop;
end $$;

create policy audit_read on app.audit_log for select to nordstyr_user
  using (tenant_id = app.current_tenant() and app.has_permission('audit.read'));

grant select on app.permissions to nordstyr_user;
grant select, insert, update, delete on app.departments, app.org_levels, app.roles, app.role_permissions, app.user_roles to nordstyr_user;
grant execute on function app.has_permission(text, uuid), app.department_subtree(uuid) to nordstyr_user;

-- ---------------------------------------------------------------------------
-- Tenant aanmaken (alleen platform, nooit nordstyr_user): niveaus, startrollen,
-- hoofdafdeling en de eerste tenantbeheerder. Standaardafdelingen: [invullen].
-- ---------------------------------------------------------------------------
create function app.create_tenant(
  p_name text, p_admin_email text, p_admin_name text default null,
  p_idp_type text default null, p_idp_ref text default null, p_admin_external_id text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid; v_admin uuid; v_root uuid; v_role uuid; v_top_level uuid;
begin
  insert into app.tenants (name, idp_type, idp_ref) values (p_name, p_idp_type, p_idp_ref)
  returning id into v_tenant;

  insert into app.org_levels (tenant_id, name, rank) values
    (v_tenant, 'C-level', 1), (v_tenant, 'Management', 2),
    (v_tenant, 'Lower management', 3), (v_tenant, 'Werknemer', 4);
  select id into v_top_level from app.org_levels where tenant_id = v_tenant and rank = 1;

  insert into app.departments (tenant_id, name) values (v_tenant, p_name) returning id into v_root;

  insert into app.roles (tenant_id, name, description, is_system) values
    (v_tenant, 'Tenantbeheerder', 'Beheert gebruikers, rollen, koppelingen en instellingen; leest niet automatisch content', true),
    (v_tenant, 'Eigenaar',        'Keurt voorstellen goed en beheert de eigen laag', true),
    (v_tenant, 'Bijdrager',       'Doet voorstellen, uploadt en zet meekijken aan', true),
    (v_tenant, 'Lezer',           'Leest goedgekeurde versies', true);

  insert into app.role_permissions (tenant_id, role_id, permission_code, scope)
  select v_tenant, r.id, p.code, p.scope
  from app.roles r
  join (values
    ('Tenantbeheerder', 'access.manage',      'organization'),
    ('Tenantbeheerder', 'users.manage',       'organization'),
    ('Tenantbeheerder', 'tenant.settings',    'organization'),
    ('Tenantbeheerder', 'connections.manage', 'organization'),
    ('Tenantbeheerder', 'ai_apps.manage',     'organization'),
    ('Tenantbeheerder', 'audit.read',         'organization'),
    ('Eigenaar',  'node.read',        'department_tree'),
    ('Eigenaar',  'node.contribute',  'department_tree'),
    ('Eigenaar',  'node.own',         'department_tree'),
    ('Eigenaar',  'proposal.approve', 'department_tree'),
    ('Bijdrager', 'node.read',        'department_tree'),
    ('Bijdrager', 'node.contribute',  'department_tree'),
    ('Lezer',     'node.read',        'department_tree')
  ) as p(role_name, code, scope) on p.role_name = r.name
  where r.tenant_id = v_tenant;

  insert into app.users (tenant_id, idp_type, external_id, email, display_name)
  values (v_tenant, p_idp_type, coalesce(p_admin_external_id, p_admin_email), p_admin_email, p_admin_name)
  returning id into v_admin;

  select id into v_role from app.roles where tenant_id = v_tenant and name = 'Tenantbeheerder';
  insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  values (v_tenant, v_admin, v_role, v_root, v_top_level);

  return v_tenant;
end $$;
revoke all on function app.create_tenant(text, text, text, text, text, text) from public;
