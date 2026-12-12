-- Demotenant met volledige reset (ontwerp "Demodataset en laad-/wisfunctie", PR 1: alleen DB).
-- Veiligheid boven alles: een echte tenant kan nooit demotenant worden en nooit gereset worden.
--  1. app.tenants.is_demo: alleen waar te zetten bij aanmaken via app.platform_demo_create; daarna onveranderlijk.
--  2. app.platform_demo_reset weigert hard als is_demo niet waar is, de naam niet klopt of de aanroeper geen
--     platformbeheerder is. Execute alleen voor nordstyr_platform.
--  3. Reset = tenant cascade-wissen (zelfde mechanisme als platform_delete_tenant) en opnieuw opbouwen met
--     hetzelfde id: rij van de tenant (plan, limieten), modules en IdP's blijven; de oudste Tenantbeheerder
--     blijft (zelfde id en login). Generiek: elke tabel met tenant_id in app en moduleschema's (ook nieuwe).
--  4. Platformlog app.platform_demo_events (wie, wanneer, welke tenant, welke set); blijft na reset en wissen.

-- ---------------------------------------------------------------------------
-- 1. Vlag is_demo, onveranderlijk
-- ---------------------------------------------------------------------------
alter table app.tenants add column is_demo boolean not null default false;
comment on column app.tenants.is_demo is
  'Demotenant: alleen te zetten bij aanmaken via app.platform_demo_create, daarna onveranderlijk. Alleen demotenants kunnen gereset worden.';

create function app.tenants_demo_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.is_demo is distinct from old.is_demo then
    raise exception 'is_demo is immutable' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' and new.is_demo and current_setting('app.demo_create', true) is distinct from new.id::text then
    raise exception 'demo tenants are created only via app.platform_demo_create' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger demo_guard before insert or update on app.tenants
  for each row execute function app.tenants_demo_guard();

-- ---------------------------------------------------------------------------
-- Basisinrichting van een tenant (niveaus, hoofdafdeling, startrollen), los van create_tenant
-- zodat de reset precies dezelfde beginstand maakt. Geeft de hoofdafdeling terug.
-- ---------------------------------------------------------------------------
create function app.seed_tenant_baseline(p_tenant uuid, p_name text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_root uuid;
begin
  insert into app.org_levels (tenant_id, name, rank) values
    (p_tenant, 'C-level', 1), (p_tenant, 'Management', 2),
    (p_tenant, 'Lower management', 3), (p_tenant, 'Werknemer', 4);

  insert into app.departments (tenant_id, name) values (p_tenant, p_name) returning id into v_root;

  insert into app.roles (tenant_id, name, description, is_system) values
    (p_tenant, 'Tenantbeheerder', 'Beheert gebruikers, rollen, koppelingen en instellingen; leest niet automatisch content', true),
    (p_tenant, 'Eigenaar',        'Keurt voorstellen goed en beheert de eigen laag', true),
    (p_tenant, 'Bijdrager',       'Doet voorstellen, uploadt en zet meekijken aan', true),
    (p_tenant, 'Lezer',           'Leest goedgekeurde versies', true);

  insert into app.role_permissions (tenant_id, role_id, permission_code, scope)
  select p_tenant, r.id, p.code, p.scope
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
  where r.tenant_id = p_tenant;

  return v_root;
end $$;
revoke all on function app.seed_tenant_baseline(uuid, text) from public;

-- Kent de Tenantbeheerder-rol toe op hoofdafdeling en hoogste niveau.
create function app.grant_tenant_admin(p_tenant uuid, p_user uuid) returns void
language sql security definer set search_path = ''
as $$
  insert into app.user_roles (tenant_id, user_id, role_id, department_id, org_level_id)
  select p_tenant, p_user,
    (select id from app.roles where tenant_id = p_tenant and name = 'Tenantbeheerder' and is_system),
    (select id from app.departments where tenant_id = p_tenant and parent_id is null),
    (select id from app.org_levels where tenant_id = p_tenant and rank = 1);
$$;
revoke all on function app.grant_tenant_admin(uuid, uuid) from public;

-- create_tenant: gedrag ongewijzigd, gebruikt nu de gedeelde basisinrichting.
create or replace function app.create_tenant(
  p_name text, p_admin_email text, p_admin_name text default null,
  p_idp_type text default null, p_idp_ref text default null, p_admin_external_id text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_tenant uuid; v_admin uuid;
begin
  insert into app.tenants (name) values (p_name) returning id into v_tenant;

  insert into app.tenant_modules (tenant_id, module_code, module_kind)
  select v_tenant, m.code, m.kind from app.modules m where m.is_default;

  if p_idp_type is not null then
    insert into app.tenant_identity_providers (tenant_id, kind, ref) values (v_tenant, p_idp_type, p_idp_ref);
    insert into app.tenant_modules (tenant_id, module_code, module_kind)
    select v_tenant, k.module_code, 'identity' from app.identity_kinds k where k.kind = p_idp_type;
  end if;

  perform app.seed_tenant_baseline(v_tenant, p_name);

  insert into app.users (tenant_id, idp_type, external_id, email, display_name)
  values (v_tenant, p_idp_type, coalesce(p_admin_external_id, p_admin_email), p_admin_email, p_admin_name)
  returning id into v_admin;
  perform app.grant_tenant_admin(v_tenant, v_admin);

  return v_tenant;
end $$;
revoke all on function app.create_tenant(text, text, text, text, text, text) from public;

-- ---------------------------------------------------------------------------
-- 4. Platformlog demo-acties. Geen FK naar tenants: blijft bestaan na reset en na wissen.
-- ---------------------------------------------------------------------------
create table app.platform_demo_events (
  id             bigint generated always as identity primary key,
  tenant_id      uuid not null,
  tenant_name    text not null,
  action         text not null check (action in ('create', 'reset')),
  actor_auth_id  uuid not null,
  set_code       text,                 -- welke dataset (bijv. 'installatie'), ingevuld door de loader
  rows_deleted   bigint,
  created_at     timestamptz not null default now()
);
create index on app.platform_demo_events (tenant_id, created_at desc);
alter table app.platform_demo_events enable row level security;
alter table app.platform_demo_events force  row level security;
-- Geen policies en geen grants: alleen security-definer-functies lezen en schrijven.
-- Geen audit-trigger: dit is zelf de platformaudit en hoort niet in de tenant (die wordt gewist).

create function app.platform_demo_events_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'platform_demo_events is append-only' using errcode = '42501';
end $$;
create trigger immutable before update or delete on app.platform_demo_events
  for each row execute function app.platform_demo_events_immutable();

-- ---------------------------------------------------------------------------
-- Platformfuncties
-- ---------------------------------------------------------------------------
create function app.platform_demo_require_admin(p_actor uuid) returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_actor is null or not app.is_platform_admin(p_actor) then
    raise exception 'platform admin required' using errcode = '42501';
  end if;
end $$;
revoke all on function app.platform_demo_require_admin(uuid) from public;

-- Nieuwe demotenant. Altijd zonder IdP: inloggen in een demo regelt een latere stap (persona's).
create function app.platform_demo_create(p_actor uuid, p_name text, p_admin_email text, p_admin_name text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_tenant uuid := gen_random_uuid(); v_admin uuid;
begin
  perform app.platform_demo_require_admin(p_actor);
  perform set_config('app.demo_create', v_tenant::text, true);
  insert into app.tenants (id, name, is_demo) values (v_tenant, p_name, true);
  perform set_config('app.demo_create', '', true);

  insert into app.tenant_modules (tenant_id, module_code, module_kind)
  select v_tenant, m.code, m.kind from app.modules m where m.is_default;
  perform app.seed_tenant_baseline(v_tenant, p_name);

  insert into app.users (tenant_id, idp_type, external_id, email, display_name)
  values (v_tenant, null, p_admin_email, p_admin_email, p_admin_name)
  returning id into v_admin;
  perform app.grant_tenant_admin(v_tenant, v_admin);

  insert into app.platform_demo_events (tenant_id, tenant_name, action, actor_auth_id)
  values (v_tenant, p_name, 'create', p_actor);
  return v_tenant;
end $$;

-- Wist ALLE data van een demotenant en zet hem terug op de beginstand. Geeft het aantal gewiste rijen.
create function app.platform_demo_reset(p_actor uuid, p_tenant uuid, p_confirm_name text, p_set_code text default null)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant  jsonb; v_modules jsonb; v_idps jsonb; v_admin jsonb;
  v_name    text;  v_deleted bigint := 0; v_n bigint; r record;
begin
  perform app.platform_demo_require_admin(p_actor);

  -- Harde guard: alleen een bestaande demotenant met de juiste naam. Rij vergrendeld tot het einde.
  select to_jsonb(t), t.name into v_tenant, v_name from app.tenants t
   where t.id = p_tenant and t.is_demo and t.name = p_confirm_name
   for update;
  if v_tenant is null then
    raise exception 'only a demo tenant can be reset, and the name must match' using errcode = '42501';
  end if;

  -- Wat blijft: tenantrij (zonder instellingen), modules, IdP's en de oudste Tenantbeheerder.
  select coalesce(jsonb_agg(to_jsonb(m)), '[]') into v_modules from app.tenant_modules m where m.tenant_id = p_tenant;
  select coalesce(jsonb_agg(to_jsonb(i)), '[]') into v_idps from app.tenant_identity_providers i where i.tenant_id = p_tenant;
  select to_jsonb(u) into v_admin from app.users u
   where u.tenant_id = p_tenant and exists (
     select 1 from app.user_roles ur join app.roles ro on ro.id = ur.role_id
      where ur.user_id = u.id and ro.name = 'Tenantbeheerder' and ro.is_system)
   order by u.created_at, u.id limit 1;
  if v_admin is null then
    raise exception 'demo tenant has no Tenantbeheerder to keep' using errcode = '22023';
  end if;

  -- Tel wat er nu staat (voor de log), in elke tabel met tenant_id in app en de moduleschema's.
  for r in
    select c.table_schema, c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.column_name = 'tenant_id' and tb.table_type = 'BASE TABLE'
      and (c.table_schema = 'app' or c.table_schema in (select schema_name from app.modules where schema_name is not null))
      and not (c.table_schema = 'app' and c.table_name = 'platform_demo_events')
  loop
    execute format('select count(*) from %I.%I where tenant_id = $1', r.table_schema, r.table_name) into v_n using p_tenant;
    v_deleted := v_deleted + v_n;
  end loop;

  -- Wissen: cascade vanaf de tenant, in wismodus (geen audit, systeemrollen en audit-log mogen weg).
  perform set_config('app.purge_tenant', p_tenant::text, true);
  delete from app.tenants where id = p_tenant;

  -- Vangnet: tabellen zonder FK naar tenants. Na deze lus mag er nergens meer een rij van deze tenant staan.
  for r in
    select c.table_schema, c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.column_name = 'tenant_id' and tb.table_type = 'BASE TABLE'
      and (c.table_schema = 'app' or c.table_schema in (select schema_name from app.modules where schema_name is not null))
      and not (c.table_schema = 'app' and c.table_name = 'platform_demo_events')
  loop
    execute format('delete from %I.%I where tenant_id = $1', r.table_schema, r.table_name) using p_tenant;
    execute format('select count(*) from %I.%I where tenant_id = $1', r.table_schema, r.table_name) into v_n using p_tenant;
    if v_n > 0 then
      raise exception 'reset left rows in %.%', r.table_schema, r.table_name using errcode = 'P0001';
    end if;
  end loop;

  -- Opbouwen met hetzelfde id (links en bladwijzers blijven werken).
  perform set_config('app.demo_create', p_tenant::text, true);
  insert into app.tenants select * from jsonb_populate_record(null::app.tenants, v_tenant || '{"settings": {}}'::jsonb);
  perform set_config('app.demo_create', '', true);
  insert into app.tenant_modules select * from jsonb_populate_recordset(null::app.tenant_modules, v_modules);
  insert into app.tenant_identity_providers select * from jsonb_populate_recordset(null::app.tenant_identity_providers, v_idps);
  perform app.seed_tenant_baseline(p_tenant, v_name);
  insert into app.users select * from jsonb_populate_record(null::app.users, v_admin);
  perform app.grant_tenant_admin(p_tenant, (v_admin ->> 'id')::uuid);
  perform set_config('app.purge_tenant', '', true);

  insert into app.platform_demo_events (tenant_id, tenant_name, action, actor_auth_id, set_code, rows_deleted)
  values (p_tenant, v_name, 'reset', p_actor, p_set_code, v_deleted);
  return v_deleted;
end $$;

-- Laatste demo-acties (voor het platformscherm, latere PR).
create function app.platform_demo_events(p_limit int default 50)
returns setof app.platform_demo_events
language sql stable security definer set search_path = ''
as $$ select * from app.platform_demo_events order by created_at desc, id desc limit least(greatest(p_limit, 1), 500) $$;

do $$
declare f text;
begin
  foreach f in array array[
    'app.platform_demo_create(uuid, text, text, text)',
    'app.platform_demo_reset(uuid, uuid, text, text)',
    'app.platform_demo_events(int)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to nordstyr_platform', f);
  end loop;
end $$;

-- platform_list_tenants toont is_demo pas in de API-PR; de kolom is via export al zichtbaar.
