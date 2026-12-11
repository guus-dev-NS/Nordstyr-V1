-- Documenten in Richtlijnen & bronnen (Guus 11 dec 2026): bij een onderwerp in een referentiekast (HR, legal, ...)
-- hangt de eigenaar bestanden (pdf, docx, xlsx, md, ...) die hier zelf bewaard worden, naast de verwijzingen naar
-- bronnen in andere systemen (ref_data.sources). Opslag: privé bucket 'reference' (EU), prefix <tenant_id>/.
-- Alleen de API (service-rol) leest en schrijft in de bucket; wie mag lezen of verwijderen bepaalt RLS op deze tabel.
-- Rechten = als bronnen: iedereen in de tenant leest, alleen de eigenaar van het onderwerp voegt toe of verwijdert.
create table ref_data.documents (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null,
  item_id       uuid not null,
  file_name     text not null check (length(file_name) between 1 and 200),
  mime_type     text not null default 'application/octet-stream' check (length(mime_type) <= 200),
  size_bytes    int  not null check (size_bytes >= 0),
  sha256        text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  storage_path  text not null unique check (storage_path like tenant_id::text || '/%'),
  created_by    uuid not null,
  created_at    timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, item_id) references ref_data.items (tenant_id, id) on delete cascade,
  foreign key (tenant_id, created_by) references app.users (tenant_id, id)
);
create index on ref_data.documents (tenant_id, item_id);
alter table ref_data.documents enable row level security;
alter table ref_data.documents force row level security;
create trigger audit after insert or update or delete on ref_data.documents
  for each row execute function app.audit_row();

create policy document_read on ref_data.documents for select to nordstyr_user
  using (tenant_id = app.current_tenant());
create policy document_insert on ref_data.documents for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and created_by = app.current_user_id() and ref_data.owns_item(item_id));
create policy document_delete on ref_data.documents for delete to nordstyr_user
  using (tenant_id = app.current_tenant() and ref_data.owns_item(item_id));
-- Geen update: een document vervang je door een nieuw te uploaden.
grant select, insert, delete on ref_data.documents to nordstyr_user;

-- Privé bucket (alleen op Supabase; lokaal bestaat het storage-schema niet). Geen policies op storage.objects.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('reference', 'reference', false, 26214400) on conflict (id) do nothing;
  end if;
end $$;
