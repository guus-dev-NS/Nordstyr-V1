-- SaaS-platformlaag (besluit Guus 6 dec 2026): team NordStyr beheert tenants, modules, plan en limieten.
-- Gescheiden van de tenantbeheerder van een klant: die kan hier niets lezen of wijzigen.
-- Platformacties lopen via security-definer-functies met execute alleen voor rol nordstyr_platform.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nordstyr_platform') then
    create role nordstyr_platform nologin noinherit nobypassrls;
  end if;
end $$;
grant nordstyr_platform to postgres;   -- API-verbinding schakelt per transactie naar deze rol
grant usage on schema app to nordstyr_platform;

-- Platformbeheerders: Supabase Auth-gebruikers van team NordStyr. Geen tenant_id (platformtabel).
create table app.platform_admins (
  auth_user_id  uuid primary key,
  email         text not null,
  created_at    timestamptz not null default now()
);
alter table app.platform_admins enable row level security;
alter table app.platform_admins force  row level security;
-- Geen policies: alleen security-definer-functies lezen deze tabel.

create function app.is_platform_admin(p_auth_user uuid) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from app.platform_admins where auth_user_id = p_auth_user) $$;
revoke all on function app.is_platform_admin(uuid) from public;

-- ---------------------------------------------------------------------------
-- Plan en limieten per tenant
-- ---------------------------------------------------------------------------
alter table app.tenants
  add column plan   text  not null default 'pilot' check (plan in ('pilot', 'standard', 'enterprise')),
  add column limits jsonb not null default '{}'::jsonb;   -- bijv. {"max_users": 50}
comment on column app.tenants.limits is 'Leeg = geen limiet. Sleutels: max_users.';

create function app.enforce_user_limit() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_max int;
begin
  select (t.limits ->> 'max_users')::int into v_max from app.tenants t where t.id = new.tenant_id;
  if v_max is not null and new.status = 'active'
     and (select count(*) from app.users u where u.tenant_id = new.tenant_id and u.status = 'active' and u.id <> new.id) >= v_max then
    raise exception 'user limit reached' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger user_limit before insert or update of status on app.users
  for each row execute function app.enforce_user_limit();

-- ---------------------------------------------------------------------------
-- Volledig verwijderen van een tenant (contracteinde, AVG). Audit-log mag dan ook weg.
-- ---------------------------------------------------------------------------
create or replace function app.audit_log_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and current_setting('app.purge_tenant', true) = old.tenant_id::text then
    return old;
  end if;
  raise exception 'audit_log is append-only' using errcode = '42501';
end $$;

create or replace function app.roles_protect_system() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.is_system and current_setting('app.purge_tenant', true) is distinct from old.tenant_id::text then
    raise exception 'system role cannot be deleted' using errcode = '42501';
  end if;
  return old;
end $$;

create or replace function app.audit_row() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  r      jsonb := to_jsonb(coalesce(new, old));
  tenant uuid  := coalesce((r ->> 'tenant_id')::uuid, case when tg_table_name = 'tenants' then (r ->> 'id')::uuid end);
begin
  if tenant::text = current_setting('app.purge_tenant', true) then
    return null;   -- tenant wordt gewist: geen nieuwe auditregels
  end if;
  insert into app.audit_log (tenant_id, actor_user_id, action, object_table, object_id, before, after)
  values (
    tenant,
    app.current_user_id(),
    lower(tg_op),
    tg_table_schema || '.' || tg_table_name,
    coalesce(r ->> 'id', r ->> 'role_id', r ->> 'group_id', r ->> 'module_code'),
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end
  );
  return null;
end $$;

-- ---------------------------------------------------------------------------
-- Platformfuncties
-- ---------------------------------------------------------------------------
create function app.platform_set_module(p_tenant uuid, p_module text, p_enabled boolean, p_config jsonb default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  insert into app.tenant_modules (tenant_id, module_code, module_kind, enabled, config)
  select p_tenant, m.code, m.kind, p_enabled, coalesce(p_config, '{}'::jsonb) from app.modules m where m.code = p_module
  on conflict (tenant_id, module_code) do update
    set enabled = excluded.enabled, config = coalesce(p_config, app.tenant_modules.config), changed_at = now();
  if not found then
    raise exception 'unknown module %', p_module using errcode = '22023';
  end if;
end $$;

create function app.platform_add_identity_provider(p_tenant uuid, p_kind text, p_ref text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  insert into app.tenant_identity_providers (tenant_id, kind, ref) values (p_tenant, p_kind, p_ref);
  perform app.platform_set_module(p_tenant, (select module_code from app.identity_kinds where kind = p_kind), true);
end $$;

create function app.platform_set_plan(p_tenant uuid, p_plan text, p_limits jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = ''
as $$ update app.tenants set plan = p_plan, limits = coalesce(p_limits, '{}'::jsonb) where id = p_tenant $$;

create function app.platform_set_status(p_tenant uuid, p_status text)
returns void language sql security definer set search_path = ''
as $$ update app.tenants set status = p_status where id = p_tenant $$;

-- Overzicht voor team NordStyr (geen content).
create function app.platform_list_tenants()
returns table (id uuid, name text, status text, plan text, limits jsonb, active_users bigint,
               modules text[], identity_providers text[], created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select t.id, t.name, t.status, t.plan, t.limits,
         (select count(*) from app.users u where u.tenant_id = t.id and u.status = 'active'),
         array(select tm.module_code from app.tenant_modules tm where tm.tenant_id = t.id and tm.enabled order by 1),
         array(select tip.kind || ':' || tip.ref from app.tenant_identity_providers tip where tip.tenant_id = t.id order by 1),
         t.created_at
  from app.tenants t order by t.created_at
$$;

-- Volledige export: alle rijen van de tenant uit de kern en uit elk moduleschema.
create function app.platform_export_tenant(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare r record; v jsonb; result jsonb;
begin
  select jsonb_build_object('tenant', to_jsonb(t), 'exported_at', now()) into result from app.tenants t where t.id = p_tenant;
  if result is null then
    raise exception 'unknown tenant' using errcode = '22023';
  end if;
  for r in
    select c.table_schema, c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.column_name = 'tenant_id' and tb.table_type = 'BASE TABLE'
      and (c.table_schema = 'app' or c.table_schema in (select schema_name from app.modules where schema_name is not null))
    order by 1, 2
  loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from %I.%I x where x.tenant_id = $1',
                   r.table_schema, r.table_name) into v using p_tenant;
    result := jsonb_set(result, array[r.table_schema || '.' || r.table_name], v);
  end loop;
  return result;
end $$;

-- Wissen vraagt de exacte naam als bevestiging; alleen een gepauzeerde tenant kan weg.
create function app.platform_delete_tenant(p_tenant uuid, p_confirm_name text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from app.tenants where id = p_tenant and name = p_confirm_name and status <> 'active') then
    raise exception 'tenant must be suspended and name must match' using errcode = '22023';
  end if;
  perform set_config('app.purge_tenant', p_tenant::text, true);
  delete from app.tenants where id = p_tenant;
  perform set_config('app.purge_tenant', '', true);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'app.create_tenant(text, text, text, text, text, text)',
    'app.platform_set_module(uuid, text, boolean, jsonb)',
    'app.platform_add_identity_provider(uuid, text, text)',
    'app.platform_set_plan(uuid, text, jsonb)',
    'app.platform_set_status(uuid, text)',
    'app.platform_list_tenants()',
    'app.platform_export_tenant(uuid)',
    'app.platform_delete_tenant(uuid, text)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to nordstyr_platform', f);
  end loop;
end $$;
grant execute on function app.is_platform_admin(uuid) to nordstyr_platform;

-- ---------------------------------------------------------------------------
-- Token-hook: platformbeheerders krijgen claim platform_admin; zonder tenant-account mag dat ook.
-- ---------------------------------------------------------------------------
create or replace function app.custom_access_token_hook(event jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_auth uuid := (event ->> 'user_id')::uuid;
  v_tenant uuid; v_user uuid; v_platform boolean := app.is_platform_admin(v_auth);
  v_claims jsonb := event -> 'claims';
begin
  begin
    select r.tenant_id, r.user_id into v_tenant, v_user from app.resolve_login(v_auth) r;
    v_claims := v_claims || jsonb_build_object('tenant_id', v_tenant, 'app_user_id', v_user);
  exception when insufficient_privilege then
    if not v_platform then
      return jsonb_build_object('error', jsonb_build_object(
        'http_code', 403, 'message', 'Je organisatie is niet aangesloten of je account is niet actief.'));
    end if;
  end;
  if v_platform then
    v_claims := v_claims || jsonb_build_object('platform_admin', true);
  end if;
  return jsonb_set(event, '{claims}', v_claims);
end $$;
revoke all on function app.custom_access_token_hook(jsonb) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant execute on function app.custom_access_token_hook(jsonb) to supabase_auth_admin;
  end if;
end $$;
