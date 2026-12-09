-- Voorstellen beoordelen (punt 3): eigenaar kan een voorstel afwijzen met reden; voorsteller kan een toelichting meegeven.
-- Afgewezen is definitief, net als superseded. Alleen de eigenaar mag een versie op 'rejected' zetten (policy version_update:
-- een bijdrager blijft beperkt tot draft/proposed).
alter table gov_library.node_versions drop constraint node_versions_status_check;
alter table gov_library.node_versions add constraint node_versions_status_check
  check (status in ('draft', 'proposed', 'published', 'superseded', 'rejected'));
alter table gov_library.node_versions add column note text check (char_length(note) <= 2000);
alter table gov_library.node_versions add column review_note text check (char_length(review_note) <= 2000);

create or replace function gov_library.versions_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.node_id <> old.node_id or new.version <> old.version or new.tenant_id <> old.tenant_id
     or new.created_by is distinct from old.created_by or new.created_at <> old.created_at then
    raise exception 'version identity is immutable' using errcode = '23514';
  end if;
  if old.status in ('superseded', 'rejected') then
    raise exception 'superseded or rejected version is final' using errcode = '23514';
  end if;
  if old.status = 'published' and (new.content <> old.content or new.status not in ('published', 'superseded')) then
    raise exception 'published version is immutable; create a new version' using errcode = '23514';
  end if;
  if new.status = 'rejected' and old.status <> 'proposed' then
    raise exception 'only a proposal can be rejected' using errcode = '23514';
  end if;
  return new;
end $$;
