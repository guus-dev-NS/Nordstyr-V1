-- AI-gebruik begrenzen en loggen. Elke taalmodelaanroep (ongeacht aanbieder) reserveert eerst een plek via app.ai_reserve:
-- dagplafond per tenant (zet team NordStyr) en dagplafond per gebruiker (zet de tenantbeheerder, binnen het maximum dat
-- team NordStyr toestaat). Het log bevat nooit inhoud of sleutels: alleen route, aanbieder/model, aantallen tekens en status.
-- Dag = kalenderdag in Europe/Amsterdam. Geblokkeerde pogingen worden gelogd maar tellen niet mee.
alter table app.tenants
  add column ai_daily_tenant   int not null default 50 check (ai_daily_tenant between 0 and 100000),
  add column ai_daily_user_max int not null default 20 check (ai_daily_user_max between 0 and 100000);

create table app.ai_runs (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references app.tenants (id) on delete cascade,
  user_id     uuid not null,
  route       text not null check (route ~ '^[a-z_.:/-]{1,60}$'),
  provider    text check (length(provider) <= 40),
  model       text check (length(model) <= 100),
  chars_in    int not null default 0 check (chars_in >= 0),
  chars_out   int check (chars_out >= 0),
  status      text not null default 'started' check (status in ('started', 'ok', 'failed', 'blocked')),
  block_reason text check (block_reason in ('tenant_limit', 'user_limit')),
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, user_id) references app.users (tenant_id, id) on delete cascade
);
create index on app.ai_runs (tenant_id, created_at desc);
create index on app.ai_runs (tenant_id, user_id, created_at desc);
alter table app.ai_runs enable row level security;
alter table app.ai_runs force row level security;
create trigger audit after insert or update or delete on app.ai_runs for each row execute function app.audit_row();
-- Alleen lezen via de API (eigen runs, of alle met tenant.settings); schrijven uitsluitend via de functies hieronder.
create policy ai_runs_read on app.ai_runs for select to nordstyr_user
  using (tenant_id = app.current_tenant() and (user_id = app.current_user_id() or app.has_permission('tenant.settings')));
grant select on app.ai_runs to nordstyr_user;

create function app.ai_day_start() returns timestamptz language sql stable set search_path = ''
as $$ select date_trunc('day', now() at time zone 'Europe/Amsterdam') at time zone 'Europe/Amsterdam' $$;

-- Effectieve limiet per gebruiker: keuze van de tenantbeheerder, nooit boven het maximum van team NordStyr.
create function app.ai_user_limit() returns int language sql stable security definer set search_path = ''
as $$ select least(coalesce((settings ->> 'ai_daily_user')::int, ai_daily_user_max), ai_daily_user_max)
      from app.tenants where id = app.current_tenant() $$;

-- Reserveren vóór de modelaanroep. Serialiseert per tenant zodat gelijktijdige aanroepen de limiet niet omzeilen.
create function app.ai_reserve(p_route text, p_provider text, p_model text, p_chars_in int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_t uuid := app.current_tenant(); v_u uuid := app.current_user_id();
  v_tl int; v_ul int := app.ai_user_limit(); v_tu bigint; v_uu bigint; v_reason text; v_id bigint;
begin
  if v_t is null or v_u is null then raise exception 'geen context' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ai:' || v_t::text, 0));
  select ai_daily_tenant into v_tl from app.tenants where id = v_t;
  select count(*), count(*) filter (where user_id = v_u) into v_tu, v_uu
    from app.ai_runs where tenant_id = v_t and created_at >= app.ai_day_start() and status <> 'blocked';
  v_reason := case when v_tu >= v_tl then 'tenant_limit' when v_uu >= v_ul then 'user_limit' end;
  insert into app.ai_runs (tenant_id, user_id, route, provider, model, chars_in, status, block_reason)
    values (v_t, v_u, p_route, left(p_provider, 40), left(p_model, 100), greatest(coalesce(p_chars_in, 0), 0),
            case when v_reason is null then 'started' else 'blocked' end, v_reason)
    returning id into v_id;
  if v_reason is not null then
    return jsonb_build_object('ok', false, 'reason', v_reason,
      'limit', case v_reason when 'tenant_limit' then v_tl else v_ul end,
      'used', case v_reason when 'tenant_limit' then v_tu else v_uu end);
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create function app.ai_finish(p_id bigint, p_ok boolean, p_chars_out int default null)
returns void language sql security definer set search_path = '' as $$
  update app.ai_runs set status = case when p_ok then 'ok' else 'failed' end, chars_out = greatest(p_chars_out, 0)
   where id = p_id and tenant_id = app.current_tenant() and user_id = app.current_user_id() and status = 'started'
$$;

-- Stand van vandaag voor de eigen tenant en gebruiker (instellingenscherm).
create function app.ai_usage() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'tenant_used', (select count(*) from app.ai_runs r where r.tenant_id = t.id and r.created_at >= app.ai_day_start() and r.status <> 'blocked'),
    'tenant_limit', t.ai_daily_tenant,
    'user_used', (select count(*) from app.ai_runs r where r.tenant_id = t.id and r.user_id = app.current_user_id() and r.created_at >= app.ai_day_start() and r.status <> 'blocked'),
    'user_limit', app.ai_user_limit(),
    'user_limit_max', t.ai_daily_user_max,
    'user_limit_set', (t.settings ->> 'ai_daily_user')::int)
  from app.tenants t where t.id = app.current_tenant() and app.current_user_id() is not null
$$;

-- Tenantbeheerder (tenant.settings): limiet per gebruiker, binnen het maximum van team NordStyr. null = terug naar dat maximum.
create function app.set_ai_user_limit(p_limit int) returns int language plpgsql security definer set search_path = '' as $$
declare v_max int;
begin
  if app.current_tenant() is null or not app.has_permission('tenant.settings') then
    raise exception 'geen recht' using errcode = '42501';
  end if;
  select ai_daily_user_max into v_max from app.tenants where id = app.current_tenant();
  if p_limit is not null and (p_limit < 0 or p_limit > v_max) then
    raise exception 'Kies een aantal tussen 0 en %.', v_max using errcode = '22023', hint = 'user';
  end if;
  update app.tenants set settings = case when p_limit is null then settings - 'ai_daily_user'
    else jsonb_set(settings, '{ai_daily_user}', to_jsonb(p_limit)) end where id = app.current_tenant();
  return app.ai_user_limit();
end $$;

-- Team NordStyr: plafonds per tenant en overzicht van het gebruik (geen inhoud).
create function app.platform_set_ai_limits(p_tenant uuid, p_daily_tenant int, p_daily_user_max int)
returns void language sql security definer set search_path = '' as $$
  update app.tenants set ai_daily_tenant = p_daily_tenant, ai_daily_user_max = p_daily_user_max where id = p_tenant
$$;

create function app.platform_ai_overview()
returns table (tenant_id uuid, name text, daily_tenant int, daily_user_max int, used_today bigint, used_30d bigint, blocked_30d bigint)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name, t.ai_daily_tenant, t.ai_daily_user_max,
    count(r.id) filter (where r.status <> 'blocked' and r.created_at >= app.ai_day_start()),
    count(r.id) filter (where r.status <> 'blocked'),
    count(r.id) filter (where r.status = 'blocked')
  from app.tenants t left join app.ai_runs r on r.tenant_id = t.id and r.created_at >= now() - interval '30 days'
  group by t.id order by t.name
$$;

do $$ declare f text; begin
  foreach f in array array['app.ai_reserve(text, text, text, int)', 'app.ai_finish(bigint, boolean, int)', 'app.ai_usage()',
    'app.set_ai_user_limit(int)', 'app.ai_user_limit()', 'app.ai_day_start()'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to nordstyr_user', f);
  end loop;
  foreach f in array array['app.platform_set_ai_limits(uuid, int, int)', 'app.platform_ai_overview()'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to nordstyr_platform', f);
  end loop;
end $$;
