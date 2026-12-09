-- Modulaire opzet (besluit Guus 6 dec 2026): kern + modules die per tenant aan/uit kunnen.
-- Regel: de kern verwijst nooit naar een module; een module verwijst alleen via (tenant_id, id) naar de kern.
--   governance  manier waarop een klant processen/kennis vastlegt (nu: bibliotheek; later ISO, SQEME, ...)
--   identity    SSO-adapter (Entra, Google, SAML, ...)
--   connector   uitlevering naar AI-toepassingen (nu: MCP)

-- ---------------------------------------------------------------------------
-- Modulecatalogus (vaste lijst uit de code) en modules per tenant
-- ---------------------------------------------------------------------------
create table app.modules (
  code          text primary key,
  kind          text not null check (kind in ('governance', 'identity', 'connector')),
  name          text not null,
  schema_name   text unique,                      -- eigen schema van de module, null = alleen code
  is_default    boolean not null default false,   -- standaard aan bij een nieuwe tenant
  unique (code, kind)
);

insert into app.modules (code, kind, name, schema_name, is_default) values
  ('gov_library',   'governance', 'Bibliotheek (kasten, boeken, pagina''s)', 'gov_library', true),
  ('sso_entra',     'identity',   'Microsoft Entra ID',                       null,          false),
  ('sso_google',    'identity',   'Google Workspace',                         null,          false),
  ('sso_saml',      'identity',   'SAML via Supabase SSO',                    null,          false),
  ('connector_mcp', 'connector',  'MCP-server voor AI-toepassingen',          null,          true);

create table app.tenant_modules (
  tenant_id     uuid not null references app.tenants (id) on delete cascade,
  module_code   text not null,
  module_kind   text not null,
  enabled       boolean not null default true,
  config        jsonb not null default '{}'::jsonb,
  changed_at    timestamptz not null default now(),
  primary key (tenant_id, module_code),
  foreign key (module_code, module_kind) references app.modules (code, kind)
);
-- Eén governance-module tegelijk per tenant: de bibliotheek óf ISO óf ...
create unique index tenant_modules_one_governance on app.tenant_modules (tenant_id)
  where module_kind = 'governance' and enabled;

create function app.module_enabled(p_code text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from app.tenant_modules tm
                 where tm.tenant_id = app.current_tenant() and tm.module_code = p_code and tm.enabled)
$$;

-- Ingeschakelde modules van de huidige tenant (voor de API om de juiste adapter te kiezen).
create function app.active_modules() returns table (code text, kind text)
language sql stable security definer set search_path = ''
as $$
  select tm.module_code, tm.module_kind from app.tenant_modules tm
  where tm.tenant_id = app.current_tenant() and tm.enabled order by 1
$$;

-- Rechten horen bij de kern (null) of bij een module; uitgeschakelde module = recht telt niet.
alter table app.permissions add column module_code text references app.modules (code);
update app.permissions set module_code = 'gov_library' where category = 'bibliotheek';

create or replace function app.has_permission(p_permission text, p_department uuid default null) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from app.user_roles ur
    join app.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
    join app.permissions p on p.code = rp.permission_code
    where ur.tenant_id = app.current_tenant()
      and ur.user_id   = app.current_user_id()
      and rp.permission_code = p_permission
      and (p.module_code is null or app.module_enabled(p.module_code))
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
-- SSO als adapter: soorten IdP (data, geen code) en de IdP's van een tenant
-- ---------------------------------------------------------------------------
create table app.identity_kinds (
  kind              text primary key,
  module_code       text not null unique references app.modules (code),
  provider_pattern  text not null,                  -- LIKE-patroon op auth.identities.provider
  ref_paths         text[] not null default '{}',   -- paden in identity_data; eerste niet-lege wint
  ref_from_provider boolean not null default false  -- ref = deel na ':' in provider (Supabase SSO)
);

insert into app.identity_kinds (kind, module_code, provider_pattern, ref_paths, ref_from_provider) values
  ('entra',  'sso_entra',  'azure',  array['{custom_claims,tid}', '{tid}'], false),
  ('google', 'sso_google', 'google', array['{custom_claims,hd}',  '{hd}'],  false),
  ('saml',   'sso_saml',   'sso:%',  '{}',                                   true);

create table app.tenant_identity_providers (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references app.tenants (id) on delete cascade,
  kind          text not null references app.identity_kinds (kind),
  ref           text not null check (length(trim(ref)) > 0),  -- Entra-tenant-ID, Google-domein, SSO-provider-ID
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (kind, ref)   -- een IdP-omgeving hoort bij precies één NordStyr-tenant
);
comment on column app.tenant_identity_providers.ref is 'Bewijs van tenant via de IdP; e-maildomein is alleen een hint.';

insert into app.tenant_identity_providers (tenant_id, kind, ref)
select t.id, t.idp_type, t.idp_ref from app.tenants t
where t.idp_ref is not null and t.idp_type in (select kind from app.identity_kinds);

insert into app.tenant_modules (tenant_id, module_code, module_kind)
select t.id, m.code, m.kind from app.tenants t cross join app.modules m where m.is_default
union
select tip.tenant_id, k.module_code, 'identity'
from app.tenant_identity_providers tip join app.identity_kinds k on k.kind = tip.kind;

alter table app.tenants drop column idp_type, drop column idp_ref;
alter table app.users drop constraint users_idp_type_check;

-- ---------------------------------------------------------------------------
-- Audit, RLS, policies. Catalogi: iedereen leest. Tenantmodules: alleen platform. IdP's: platform schrijft.
-- ---------------------------------------------------------------------------
create trigger audit after insert or update or delete on app.tenant_modules
  for each row execute function app.audit_row();
create trigger audit after insert or update or delete on app.tenant_identity_providers
  for each row execute function app.audit_row();

do $$
declare tbl text;
begin
  foreach tbl in array array['modules', 'tenant_modules', 'identity_kinds', 'tenant_identity_providers'] loop
    execute format('alter table app.%I enable row level security', tbl);
    execute format('alter table app.%I force row level security', tbl);
  end loop;
end $$;

create policy catalogue_read on app.modules        for select to nordstyr_user using (true);
create policy catalogue_read on app.identity_kinds for select to nordstyr_user using (true);
-- tenant_modules: geen policy voor nordstyr_user. Alleen team NordStyr (platform) leest en schakelt
-- (besluit Guus 6 dec 2026); de kern vraagt het op via app.module_enabled (security definer).
create policy settings_read on app.tenant_identity_providers for select to nordstyr_user
  using (tenant_id = app.current_tenant() and app.has_permission('tenant.settings'));

grant select on app.modules, app.identity_kinds, app.tenant_identity_providers to nordstyr_user;
grant execute on function app.module_enabled(text), app.active_modules() to nordstyr_user;

-- ---------------------------------------------------------------------------
-- Tenant aanmaken: zet standaardmodules aan en koppelt de IdP (indien opgegeven).
-- ---------------------------------------------------------------------------
create or replace function app.create_tenant(
  p_name text, p_admin_email text, p_admin_name text default null,
  p_idp_type text default null, p_idp_ref text default null, p_admin_external_id text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid; v_admin uuid; v_root uuid; v_role uuid; v_top_level uuid;
begin
  insert into app.tenants (name) values (p_name) returning id into v_tenant;

  insert into app.tenant_modules (tenant_id, module_code, module_kind)
  select v_tenant, m.code, m.kind from app.modules m where m.is_default;

  if p_idp_type is not null then
    insert into app.tenant_identity_providers (tenant_id, kind, ref) values (v_tenant, p_idp_type, p_idp_ref);
    insert into app.tenant_modules (tenant_id, module_code, module_kind)
    select v_tenant, k.module_code, 'identity' from app.identity_kinds k where k.kind = p_idp_type;
  end if;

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

-- ---------------------------------------------------------------------------
-- Login: IdP-soort uit identity_kinds, tenant uit tenant_identity_providers, SSO-module moet aan staan.
-- ---------------------------------------------------------------------------
create or replace function app.resolve_login(p_auth_user uuid) returns table (tenant_id uuid, user_id uuid)
language plpgsql security definer set search_path = ''
as $$
declare
  v_provider text; v_data jsonb; v_ref text; v_kind app.identity_kinds; v_path text;
  v_tenant uuid; v_user uuid; v_status text; v_email text; v_sub text;
begin
  -- Al gekoppeld?
  select u.tenant_id, u.id, u.status into v_tenant, v_user, v_status
  from app.users u where u.auth_user_id = p_auth_user;

  if v_user is null then
    select i.provider, i.identity_data into v_provider, v_data
    from auth.identities i where i.user_id = p_auth_user
    order by i.last_sign_in_at desc nulls last limit 1;

    select k.* into v_kind from app.identity_kinds k where v_provider like k.provider_pattern limit 1;
    if v_kind.kind is not null then
      if v_kind.ref_from_provider then
        v_ref := nullif(split_part(v_provider, ':', 2), '');
      else
        foreach v_path in array v_kind.ref_paths loop
          v_ref := coalesce(v_ref, v_data #>> v_path::text[]);
        end loop;
      end if;
    end if;

    if v_ref is null then
      raise exception 'no organisation for this login' using errcode = '42501';
    end if;

    select t.id into v_tenant
    from app.tenant_identity_providers tip
    join app.tenants t on t.id = tip.tenant_id and t.status = 'active'
    join app.tenant_modules tm on tm.tenant_id = tip.tenant_id and tm.module_code = v_kind.module_code and tm.enabled
    where tip.kind = v_kind.kind and tip.ref = v_ref;
    if v_tenant is null then
      raise exception 'no organisation for this login' using errcode = '42501';
    end if;

    v_email := lower(v_data ->> 'email');
    v_sub   := coalesce(v_data ->> 'sub', v_data ->> 'provider_id');

    -- Bestaande, nog niet gekoppelde gebruiker (bijv. eerste beheerder of via groepsync)
    select u.id, u.status into v_user, v_status from app.users u
    where u.tenant_id = v_tenant and u.auth_user_id is null
      and (u.external_id = v_sub or lower(u.email) = v_email)
    order by (u.external_id = v_sub) desc
    limit 1;

    if v_user is not null then
      update app.users set auth_user_id = p_auth_user, external_id = coalesce(v_sub, external_id),
             idp_type = v_kind.kind where id = v_user;
    else
      insert into app.users (tenant_id, auth_user_id, idp_type, external_id, email, display_name)
      values (v_tenant, p_auth_user, v_kind.kind, v_sub, v_email,
              coalesce(v_data ->> 'full_name', v_data ->> 'name'))
      returning id, status into v_user, v_status;
    end if;
  end if;

  if v_status <> 'active' or not exists (select 1 from app.tenants t where t.id = v_tenant and t.status = 'active') then
    raise exception 'account not active' using errcode = '42501';
  end if;

  return query select v_tenant, v_user;
end $$;
revoke all on function app.resolve_login(uuid) from public;
