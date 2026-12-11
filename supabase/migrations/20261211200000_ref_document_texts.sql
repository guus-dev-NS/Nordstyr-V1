-- Tekst van documenten in Richtlijnen & bronnen (Guus 11 dec 2026): AI leest de inhoud van geüploade bestanden.
-- De API haalt bij upload de tekst uit het bestand (pdf, docx, xlsx, csv, md, txt) en bewaart die hier, in dezelfde
-- transactie als het document. Afgeleide data: altijd opnieuw te maken uit het origineel in de bucket.
-- Bewust zonder audit-trigger (zoals app.rate_buckets): de tekst kan honderden kB zijn en zou de audit trail
-- verdubbelen; toevoegen en verwijderen van het document zelf staat al in de audit trail (ref_data.documents).
-- Rechten = als het document: iedereen in de tenant leest, alleen de eigenaar van het onderwerp schrijft of wist.
create table ref_data.document_texts (
  tenant_id    uuid not null,
  document_id  uuid not null,
  status       text not null check (status in ('ok', 'unsupported', 'empty', 'unreadable', 'too_large')),
  text         text not null default '' check (length(text) <= 300000),
  truncated    boolean not null default false,
  created_at   timestamptz not null default now(),
  primary key (tenant_id, document_id),
  check (status = 'ok' or text = ''),
  foreign key (tenant_id, document_id) references ref_data.documents (tenant_id, id) on delete cascade
);
alter table ref_data.document_texts enable row level security;
alter table ref_data.document_texts force row level security;

create policy document_text_read on ref_data.document_texts for select to nordstyr_user
  using (tenant_id = app.current_tenant());
create policy document_text_insert on ref_data.document_texts for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and exists (select 1 from ref_data.documents d
    where d.tenant_id = document_texts.tenant_id and d.id = document_texts.document_id and ref_data.owns_item(d.item_id)));
create policy document_text_delete on ref_data.document_texts for delete to nordstyr_user
  using (tenant_id = app.current_tenant() and exists (select 1 from ref_data.documents d
    where d.tenant_id = document_texts.tenant_id and d.id = document_texts.document_id and ref_data.owns_item(d.item_id)));
-- Geen update: opnieuw lezen = wissen en opnieuw invoegen.
grant select, insert, delete on ref_data.document_texts to nordstyr_user;
