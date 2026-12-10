-- Documentimport: het originele bestand blijft bewaard (besluit Guus 9 dec 2026), in EU-opslag (Supabase Storage,
-- Frankfurt), privé bucket 'imports' onder prefix <tenant_id>/. Alleen de API (service-rol) leest en schrijft daar;
-- wie het mag downloaden bepaalt RLS op deze tabel. Elke rij valt onder de audit-trigger.
create table gov_library.version_sources (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null,
  node_id       uuid not null,
  version       int  not null,
  file_name     text not null check (length(file_name) between 1 and 200),
  mime_type     text not null default 'application/octet-stream' check (length(mime_type) <= 200),
  size_bytes    int  not null check (size_bytes >= 0),
  sha256        text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  storage_path  text not null check (storage_path like tenant_id::text || '/%'),
  created_by    uuid not null,
  created_at    timestamptz not null default now(),
  unique (tenant_id, node_id, version),
  foreign key (tenant_id, node_id, version) references gov_library.node_versions (tenant_id, node_id, version) on delete cascade,
  foreign key (tenant_id, created_by) references app.users (tenant_id, id)
);
alter table gov_library.version_sources enable row level security;
alter table gov_library.version_sources force row level security;
create trigger audit after insert or update or delete on gov_library.version_sources
  for each row execute function app.audit_row();

-- Lezen: eigenaar van de pagina (beoordeelt het voorstel) en wie het bestand uploadde. Invoegen: bijdrager, als zichzelf.
-- Geen update of delete: de bron hoort onveranderlijk bij de versie.
create policy source_read on gov_library.version_sources for select to nordstyr_user
  using (tenant_id = app.current_tenant() and (gov_library.can(node_id, 'own') or created_by = app.current_user_id()));
create policy source_insert on gov_library.version_sources for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and created_by = app.current_user_id() and gov_library.can(node_id, 'contribute'));
grant select, insert on gov_library.version_sources to nordstyr_user;

-- Privé bucket (alleen op Supabase; lokaal bestaat het storage-schema niet). Geen policies op storage.objects:
-- gebruikers kunnen er niet rechtstreeks bij, alleen via de API.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('imports', 'imports', false, 10485760) on conflict (id) do nothing;
  end if;
end $$;
