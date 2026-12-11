-- Wat AI krijgt (Deliver, besluit Guus 11 dec 2026: "open, per koppeling dicht te zetten").
-- Standaard krijgt een AI-koppeling wat de gebruiker mag lezen. Een beheerder (access.manage) kan:
--   - items blokkeren (effect block): voor alle AI of één koppeling, voor iedereen of één rol;
--   - een koppeling op 'allowlist' zetten: dan krijgt die alleen items met een allow-regel.
-- Een regel op een item geldt ook voor alles eronder (de API toetst item + kruimelpad). Blokkeren wint van toestaan.
-- Kern, los van het kennismodel: item_id is een id uit elke module (kennisbank, richtlijnen & bronnen), zonder FK.

create table app.ai_client_policies (
  tenant_id   uuid not null references app.tenants (id) on delete cascade,
  client_id   uuid not null,                          -- OAuth-client (AI-koppeling), zoals in app.deliveries
  mode        text not null default 'open' check (mode in ('open', 'allowlist')),
  updated_at  timestamptz not null default now(),
  primary key (tenant_id, client_id)
);
alter table app.ai_client_policies enable row level security;
alter table app.ai_client_policies force row level security;
create trigger audit after insert or update or delete on app.ai_client_policies
  for each row execute function app.audit_row();

create table app.ai_exposure_rules (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references app.tenants (id) on delete cascade,
  item_id     uuid not null,                          -- item uit een module; geen FK (kern kent geen module)
  client_id   uuid,                                   -- null = alle AI-koppelingen
  role_id     uuid,                                   -- null = alle gebruikers
  effect      text not null check (effect in ('block', 'allow')),
  note        text check (char_length(note) <= 500),
  created_by  uuid,
  created_at  timestamptz not null default now(),
  unique nulls not distinct (tenant_id, item_id, client_id, role_id, effect),
  foreign key (tenant_id, role_id) references app.roles (tenant_id, id) on delete cascade
);
create index on app.ai_exposure_rules (tenant_id, client_id);
alter table app.ai_exposure_rules enable row level security;
alter table app.ai_exposure_rules force row level security;
create trigger audit after insert or update or delete on app.ai_exposure_rules
  for each row execute function app.audit_row();

create function app.ai_exposure_fill() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.created_by := app.current_user_id();
  new.created_at := now();
  return new;
end $$;
create trigger fill before insert on app.ai_exposure_rules for each row execute function app.ai_exposure_fill();

-- Beheren en lezen: alleen access.manage (zelfde recht als wie-ziet-wat).
create policy ai_policy_all on app.ai_client_policies for all to nordstyr_user
  using (tenant_id = app.current_tenant() and app.has_permission('access.manage'))
  with check (tenant_id = app.current_tenant() and app.has_permission('access.manage'));
create policy ai_rule_read on app.ai_exposure_rules for select to nordstyr_user
  using (tenant_id = app.current_tenant() and app.has_permission('access.manage'));
create policy ai_rule_insert on app.ai_exposure_rules for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and app.has_permission('access.manage'));
create policy ai_rule_update on app.ai_exposure_rules for update to nordstyr_user
  using (tenant_id = app.current_tenant() and app.has_permission('access.manage'))
  with check (tenant_id = app.current_tenant() and app.has_permission('access.manage'));
create policy ai_rule_delete on app.ai_exposure_rules for delete to nordstyr_user
  using (tenant_id = app.current_tenant() and app.has_permission('access.manage'));
grant select, insert, update, delete on app.ai_client_policies, app.ai_exposure_rules to nordstyr_user;

-- Wat geldt nu voor deze gebruiker en koppeling (p_client null = eigen sessie, bijv. "test de context").
-- Security definer: de gebruiker leest de regels niet zelf, krijgt alleen ids terug om te filteren.
create function app.ai_exposure(p_client uuid)
returns table (mode text, blocked uuid[], allowed uuid[])
language sql stable security definer set search_path = '' as $$
  with mine as (
    select r.item_id, r.effect from app.ai_exposure_rules r
    where r.tenant_id = app.current_tenant() and app.current_user_id() is not null
      and (r.client_id is null or r.client_id = p_client)
      and (r.role_id is null or r.role_id in (
        select ur.role_id from app.user_roles ur
        where ur.tenant_id = app.current_tenant() and ur.user_id = app.current_user_id()))
  )
  select coalesce((select p.mode from app.ai_client_policies p
                   where p.tenant_id = app.current_tenant() and p.client_id = p_client), 'open'),
         coalesce((select array_agg(distinct item_id) from mine where effect = 'block'), '{}'),
         coalesce((select array_agg(distinct item_id) from mine where effect = 'allow'), '{}')
$$;
revoke all on function app.ai_exposure(uuid) from public;
grant execute on function app.ai_exposure(uuid) to nordstyr_user;

-- Leveringslog: hoeveel items om deze regels zijn achtergehouden (geen ids: die zeggen al te veel).
alter table app.deliveries add column withheld integer not null default 0 check (withheld between 0 and 1000);
