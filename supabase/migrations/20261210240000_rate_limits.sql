-- Rate limit per gebruiker en per tenant op alle API- en MCP-routes (aanvulling op de dagquota voor taalmodellen).
-- Venster = kalenderminuut. Plafonds per tenant zet alleen team NordStyr. Telling blijft per minuut bewaard en wordt
-- opgeruimd; er is bewust geen audit-trigger (één rij-update per verzoek zou het auditlog vullen).
alter table app.tenants
  add column rate_user_min   int not null default 180  check (rate_user_min between 1 and 100000),
  add column rate_tenant_min int not null default 1200 check (rate_tenant_min between 1 and 1000000);

create table app.rate_buckets (
  tenant_id uuid not null references app.tenants (id) on delete cascade,
  user_id   uuid not null,
  bucket    timestamptz not null,
  n         int not null default 0,
  primary key (tenant_id, bucket, user_id),
  foreign key (tenant_id, user_id) references app.users (tenant_id, id) on delete cascade
);
alter table app.rate_buckets enable row level security;
alter table app.rate_buckets force row level security;
-- Geen policies en geen rechten: alleen app.rate_hit schrijft.

create function app.rate_hit() returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_t uuid := app.current_tenant(); v_u uuid := app.current_user_id();
  v_b timestamptz := date_trunc('minute', now()); v_n int; v_tn bigint; v_ul int; v_tl int;
begin
  if v_t is null or v_u is null then raise exception 'geen context' using errcode = '42501'; end if;
  insert into app.rate_buckets as r (tenant_id, user_id, bucket, n) values (v_t, v_u, v_b, 1)
    on conflict (tenant_id, bucket, user_id) do update set n = r.n + 1 returning r.n into v_n;
  select rate_user_min, rate_tenant_min into v_ul, v_tl from app.tenants where id = v_t;
  select coalesce(sum(n), 0) into v_tn from app.rate_buckets where tenant_id = v_t and bucket = v_b;
  if random() < 0.01 then delete from app.rate_buckets where bucket < now() - interval '1 hour'; end if;
  if v_n > v_ul then return jsonb_build_object('ok', false, 'scope', 'user', 'limit', v_ul, 'retry_after', 60 - extract(second from now())::int); end if;
  if v_tn > v_tl then return jsonb_build_object('ok', false, 'scope', 'tenant', 'limit', v_tl, 'retry_after', 60 - extract(second from now())::int); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function app.rate_hit() from public;
grant execute on function app.rate_hit() to nordstyr_user;

create function app.platform_set_rate_limits(p_tenant uuid, p_per_user_min int, p_per_tenant_min int)
returns void language sql security definer set search_path = '' as $$
  update app.tenants set rate_user_min = p_per_user_min, rate_tenant_min = p_per_tenant_min where id = p_tenant
$$;
revoke all on function app.platform_set_rate_limits(uuid, int, int) from public;
grant execute on function app.platform_set_rate_limits(uuid, int, int) to nordstyr_platform;

-- Overzicht uitbreiden met de verzoeklimieten (zelfde scherm als de AI-plafonds).
drop function app.platform_ai_overview();
create function app.platform_ai_overview()
returns table (tenant_id uuid, name text, daily_tenant int, daily_user_max int, used_today bigint, used_30d bigint, blocked_30d bigint,
               rate_user_min int, rate_tenant_min int)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name, t.ai_daily_tenant, t.ai_daily_user_max,
    count(r.id) filter (where r.status <> 'blocked' and r.created_at >= app.ai_day_start()),
    count(r.id) filter (where r.status <> 'blocked'),
    count(r.id) filter (where r.status = 'blocked'),
    t.rate_user_min, t.rate_tenant_min
  from app.tenants t left join app.ai_runs r on r.tenant_id = t.id and r.created_at >= now() - interval '30 days'
  group by t.id order by t.name
$$;
revoke all on function app.platform_ai_overview() from public;
grant execute on function app.platform_ai_overview() to nordstyr_platform;
