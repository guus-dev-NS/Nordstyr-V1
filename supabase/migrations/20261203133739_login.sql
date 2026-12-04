-- Login: koppelt een Supabase Auth-gebruiker aan precies één tenant en één app.users-rij,
-- en zet tenant_id en app_user_id in het access token (Custom Access Token Hook).
--
-- Tenant wordt vastgesteld via de IdP, niet via het e-maildomein (techplan §3):
--   Microsoft (azure): tid uit de provider-claims  -> tenants.idp_type = 'entra',  idp_ref = tid
--   Google:            hd (Workspace-domein)       -> tenants.idp_type = 'google', idp_ref = hd
--   SAML (sso:<id>):   Supabase SSO-provider-ID    -> tenants.idp_type = 'saml',   idp_ref = id
-- Afwijking: Google levert in het ID-token geen klant-ID, alleen hd. Te verifiëren bij eerste echte login.
--
-- Bron is auth.identities (door de provider gevuld). user_metadata is door de gebruiker
-- te wijzigen en wordt nooit gebruikt voor autorisatie.
-- Nieuwe gebruikers worden just-in-time aangemaakt zonder rol: ze zien niets tot een beheerder
-- een rol toekent. Elke tokenverversing controleert opnieuw of de gebruiker nog actief is.

create function app.resolve_login(p_auth_user uuid) returns table (tenant_id uuid, user_id uuid)
language plpgsql security definer set search_path = ''
as $$
declare
  v_provider text; v_data jsonb; v_ref text; v_type text; v_tenant uuid; v_user uuid; v_status text;
  v_email text; v_sub text;
begin
  -- Al gekoppeld?
  select u.tenant_id, u.id, u.status into v_tenant, v_user, v_status
  from app.users u where u.auth_user_id = p_auth_user;

  if v_user is null then
    select i.provider, i.identity_data into v_provider, v_data
    from auth.identities i where i.user_id = p_auth_user
    order by i.last_sign_in_at desc nulls last limit 1;

    if v_provider = 'azure' then
      v_type := 'entra';  v_ref := coalesce(v_data #>> '{custom_claims,tid}', v_data ->> 'tid');
    elsif v_provider = 'google' then
      v_type := 'google'; v_ref := coalesce(v_data #>> '{custom_claims,hd}', v_data ->> 'hd');
    elsif v_provider like 'sso:%' then
      v_type := 'saml';   v_ref := substr(v_provider, 5);
    end if;

    if v_ref is null then
      raise exception 'no organisation for this login' using errcode = '42501';
    end if;

    select t.id into v_tenant from app.tenants t
    where t.idp_type = v_type and t.idp_ref = v_ref and t.status = 'active';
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
             idp_type = v_type where id = v_user;
    else
      insert into app.users (tenant_id, auth_user_id, idp_type, external_id, email, display_name)
      values (v_tenant, p_auth_user, v_type, v_sub, v_email,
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

-- Custom Access Token Hook. Aanzetten: Authentication > Hooks > Custom Access Token > app.custom_access_token_hook
-- (lokaal: [auth.hook.custom_access_token] in config). Bij geen tenant of inactief: 403, geen token.
create function app.custom_access_token_hook(event jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid; v_user uuid;
begin
  select r.tenant_id, r.user_id into v_tenant, v_user from app.resolve_login((event ->> 'user_id')::uuid) r;
  return jsonb_set(event, '{claims}',
    (event -> 'claims') || jsonb_build_object('tenant_id', v_tenant, 'app_user_id', v_user));
exception when insufficient_privilege then
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403, 'message', 'Je organisatie is niet aangesloten of je account is niet actief.'));
end $$;

revoke all on function app.custom_access_token_hook(jsonb) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema app to supabase_auth_admin;
    grant execute on function app.custom_access_token_hook(jsonb) to supabase_auth_admin;
  end if;
end $$;
