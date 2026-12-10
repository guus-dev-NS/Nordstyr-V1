-- Meldingen (bel in de topbalk). De meldingen zelf worden afgeleid uit bestaande gegevens (voorstellen, reviewdatum,
-- besluiten) en passen dus automatisch bij de rechten van de lezer; alleen "gezien tot" wordt bewaard.
-- Titels tonen we alleen als de gebruiker de pagina mag lezen (zie API).

-- "Gezien tot" per gebruiker: alles met een tijdstip daarna telt als ongelezen.
create table app.notification_state (
  tenant_id uuid not null references app.tenants (id) on delete cascade,
  user_id   uuid not null,
  seen_at   timestamptz not null default now(),
  primary key (tenant_id, user_id),
  foreign key (tenant_id, user_id) references app.users (tenant_id, id) on delete cascade
);
alter table app.notification_state enable row level security;
alter table app.notification_state force row level security;
create trigger audit after insert or update or delete on app.notification_state
  for each row execute function app.audit_row();
create policy ns_own on app.notification_state for all to nordstyr_user
  using (tenant_id = app.current_tenant() and user_id = app.current_user_id())
  with check (tenant_id = app.current_tenant() and user_id = app.current_user_id());
grant select, insert, update on app.notification_state to nordstyr_user;

-- Besluittijdstip van een voorstel: wanneer het gepubliceerd of afgewezen werd. reviewed_at verschuift later nog
-- bij de reviewcyclus, dus dat is geen betrouwbare gebeurtenis voor de voorsteller.
alter table gov_library.node_versions add column decided_at timestamptz;
update gov_library.node_versions set decided_at = reviewed_at
  where status in ('published', 'superseded', 'rejected') and reviewed_at is not null;

create function gov_library.set_decided_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status in ('draft', 'proposed') and new.status in ('published', 'rejected') then
    new.decided_at := now();
  else
    new.decided_at := old.decided_at;   -- wordt nooit door de aanroeper gezet
  end if;
  return new;
end $$;
create trigger decided before update on gov_library.node_versions
  for each row execute function gov_library.set_decided_at();
