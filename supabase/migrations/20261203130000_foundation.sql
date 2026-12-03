-- Fundament: schema, runtime-rol, tenantcontext, tenants, gebruikers, groepen, audit-log.
-- Alles staat in schema `app`, dat NIET via de Supabase Data API wordt ontsloten.
-- API, MCP-server en workers verbinden als een loginrol die lid is van `nordstyr_user`
-- en zetten per transactie de context met app.set_context(tenant, user).

create extension if not exists pgcrypto with schema extensions;

create schema if not exists app;
revoke all on schema app from public;

-- Runtime-rol: geen BYPASSRLS, geen login. Loginrollen worden buiten de migraties aangemaakt.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nordstyr_user') then
    create role nordstyr_user nologin noinherit nobypassrls;
  end if;
end $$;
grant nordstyr_user to postgres;
grant usage on schema app to nordstyr_user;

-- ---------------------------------------------------------------------------
-- Tenantcontext. Zonder context geven deze null en levert elke policy nul rijen.
-- ---------------------------------------------------------------------------
create function app.current_tenant() returns uuid
language sql stable
as $$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;

create function app.current_user_id() returns uuid
language sql stable
as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

-- ---------------------------------------------------------------------------
-- Tenants
-- ---------------------------------------------------------------------------
create table app.tenants (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(trim(name)) > 0),
  region        text not null default 'eu-central-1',
  idp_type      text check (idp_type in ('entra', 'google', 'saml', 'oidc')),
  idp_ref       text unique,           -- Entra-tenant-ID, Google-klant-ID of SAML/OIDC-issuer
  status        text not null default 'active' check (status in ('active', 'suspended', 'deleted')),
  settings      jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);
comment on column app.tenants.idp_ref is 'Bewijs van tenant via de IdP; e-maildomein is alleen een hint.';

-- ---------------------------------------------------------------------------
-- Gebruikers en groepen (één intern model; IdP-adapters vullen het)
-- ---------------------------------------------------------------------------
create table app.users (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references app.tenants (id) on delete cascade,
  auth_user_id  uuid unique,           -- koppeling met de auth-provider (Supabase Auth: auth.users.id)
  idp_type      text check (idp_type in ('entra', 'google', 'saml', 'oidc', 'local')),
  external_id   text,                  -- ID uit de IdP van de klant
  email         text,
  display_name  text,
  status        text not null default 'active' check (status in ('active', 'deactivated')),
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, external_id)
);

create table app.groups (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references app.tenants (id) on delete cascade,
  name          text not null,
  source        text not null default 'manual' check (source in ('manual', 'idp')),
  external_id   text,
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);

create table app.group_members (
  tenant_id     uuid not null,
  group_id      uuid not null,
  user_id       uuid not null,
  primary key (tenant_id, group_id, user_id),
  foreign key (tenant_id, group_id) references app.groups (tenant_id, id) on delete cascade,
  foreign key (tenant_id, user_id)  references app.users  (tenant_id, id) on delete cascade
);
create index on app.group_members (tenant_id, user_id);

-- Zet de context voor één transactie. Weigert een gebruiker die niet (actief) bij de tenant hoort.
create function app.set_context(p_tenant uuid, p_user uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from app.users u join app.tenants t on t.id = u.tenant_id
    where u.id = p_user and u.tenant_id = p_tenant and u.status = 'active' and t.status = 'active'
  ) then
    raise exception 'invalid tenant context' using errcode = '42501';
  end if;
  perform set_config('app.tenant_id', p_tenant::text, true);
  perform set_config('app.user_id',   p_user::text,   true);
end $$;

-- ---------------------------------------------------------------------------
-- Audit-log: append-only, gevuld door triggers
-- ---------------------------------------------------------------------------
create table app.audit_log (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references app.tenants (id) on delete cascade,
  actor_user_id uuid,                  -- null = platform/migratie
  action        text not null,         -- insert | update | delete | <commando>
  object_table  text not null,
  object_id     text,
  before        jsonb,
  after         jsonb,
  at            timestamptz not null default now()
);
create index on app.audit_log (tenant_id, at desc);

create function app.audit_log_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_log is append-only' using errcode = '42501';
end $$;

create trigger audit_log_no_update before update or delete on app.audit_log
  for each row execute function app.audit_log_immutable();
create trigger audit_log_no_truncate before truncate on app.audit_log
  for each statement execute function app.audit_log_immutable();

-- Generieke audit-trigger voor elke tenanttabel.
create function app.audit_row() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  r      jsonb := to_jsonb(coalesce(new, old));
  tenant uuid  := coalesce((r ->> 'tenant_id')::uuid, case when tg_table_name = 'tenants' then (r ->> 'id')::uuid end);
begin
  insert into app.audit_log (tenant_id, actor_user_id, action, object_table, object_id, before, after)
  values (
    tenant,
    app.current_user_id(),
    lower(tg_op),
    tg_table_name,
    coalesce(r ->> 'id', r ->> 'role_id', r ->> 'group_id'),
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end
  );
  return null;
end $$;

create trigger audit after insert or update on app.tenants
  for each row execute function app.audit_row();
create trigger audit after insert or update or delete on app.users
  for each row execute function app.audit_row();
create trigger audit after insert or update or delete on app.groups
  for each row execute function app.audit_row();
create trigger audit after insert or update or delete on app.group_members
  for each row execute function app.audit_row();

-- ---------------------------------------------------------------------------
-- RLS: aan en FORCE op elke tabel. Schrijfpolicies volgen in de rollenmigratie.
-- ---------------------------------------------------------------------------
alter table app.tenants       enable row level security;
alter table app.tenants       force  row level security;
alter table app.users         enable row level security;
alter table app.users         force  row level security;
alter table app.groups        enable row level security;
alter table app.groups        force  row level security;
alter table app.group_members enable row level security;
alter table app.group_members force  row level security;
alter table app.audit_log     enable row level security;
alter table app.audit_log     force  row level security;

create policy tenant_read on app.tenants       for select to nordstyr_user using (id = app.current_tenant());
create policy tenant_read on app.users         for select to nordstyr_user using (tenant_id = app.current_tenant());
create policy tenant_read on app.groups        for select to nordstyr_user using (tenant_id = app.current_tenant());
create policy tenant_read on app.group_members for select to nordstyr_user using (tenant_id = app.current_tenant());

grant select on app.tenants to nordstyr_user;
grant select, insert, update, delete on app.users, app.groups, app.group_members to nordstyr_user;
grant select on app.audit_log to nordstyr_user;   -- nooit insert/update/delete: alleen via triggers

revoke all on function app.set_context(uuid, uuid) from public;
grant execute on function app.set_context(uuid, uuid) to nordstyr_user;
grant execute on function app.current_tenant(), app.current_user_id() to nordstyr_user;
revoke all on function app.audit_row() from public;
