-- Leveringslog (Fase 1, Deliver): wat NordStyr aan welke AI-toepassing en gebruiker leverde, per toolaanroep.
-- Append-only. Slaat alleen verwijzingen op (id + versie), nooit de inhoud zelf: wie het log leest ziet titels
-- alleen als hij de pagina zelf mag lezen (beheerder is niet automatisch lezer). Kern verwijst niet naar een
-- module: items is een lijst met ids zonder FK.
create table app.deliveries (
  id           bigint generated always as identity primary key,
  tenant_id    uuid not null references app.tenants (id) on delete cascade,
  user_id      uuid not null,
  channel      text not null default 'mcp' check (channel in ('mcp', 'api')),
  client_id    uuid,                                   -- OAuth-client uit het token (null = eigen sessie)
  client_name  text check (length(client_name) <= 200), -- door trigger gezet uit auth.oauth_clients
  tool         text not null check (tool ~ '^[a-z_]{1,50}$'),
  query        text check (length(query) <= 2000),
  items        jsonb not null default '[]' check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 200),
  at           timestamptz not null default now(),
  foreign key (tenant_id, user_id) references app.users (tenant_id, id) on delete cascade
);
create index on app.deliveries (tenant_id, at desc);
create index on app.deliveries (tenant_id, user_id, at desc);
alter table app.deliveries enable row level security;
alter table app.deliveries force row level security;
create trigger audit after insert or update or delete on app.deliveries
  for each row execute function app.audit_row();

-- Naam van de AI-toepassing vastleggen op het moment van leveren (clients zijn projectbreed in Supabase Auth,
-- de gebruiker kan ze niet lezen). Lokaal/CI bestaat auth.oauth_clients niet: dan blijft de naam leeg.
create function app.deliveries_fill() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.at := now();
  new.client_name := null;
  if new.client_id is not null and to_regclass('auth.oauth_clients') is not null then
    execute 'select left(client_name, 200) from auth.oauth_clients where id = $1' into new.client_name using new.client_id;
  end if;
  return new;
end $$;
create trigger fill before insert on app.deliveries for each row execute function app.deliveries_fill();
revoke all on function app.deliveries_fill() from public;

-- Lezen: eigen leveringen, of alle met audit.read. Schrijven: alleen als jezelf. Geen update/delete.
create policy delivery_read on app.deliveries for select to nordstyr_user
  using (tenant_id = app.current_tenant() and (user_id = app.current_user_id() or app.has_permission('audit.read')));
create policy delivery_insert on app.deliveries for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and user_id = app.current_user_id());
grant select, insert on app.deliveries to nordstyr_user;
