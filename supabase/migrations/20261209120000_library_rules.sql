-- Aanscherping bibliotheekregels, gevonden bij het bouwen van de beheer-API:
-- 1. Een bijdrager mocht een gepubliceerde versie terugzetten naar concept (en dus wijzigen).
--    Nu: bijdragers wijzigen alleen concepten en voorstellen; alleen de eigenaar raakt de rest.
-- 2. Gepubliceerde inhoud is onveranderlijk. Toegestaan: published -> superseded, en reviewed_at/reviewed_by
--    bijwerken (eigenaar bevestigt dat de pagina nog klopt). Superseded is definitief.
-- 3. Een knoop naar de bovenste laag verplaatsen vereist node.own in zijn afdeling, net als aanmaken.

drop policy version_update on gov_library.node_versions;
create policy version_update on gov_library.node_versions for update to nordstyr_user
  using (tenant_id = app.current_tenant() and (
    (status in ('draft', 'proposed') and gov_library.can(node_id, 'contribute')) or gov_library.can(node_id, 'own')))
  with check (tenant_id = app.current_tenant() and (
    (status in ('draft', 'proposed') and gov_library.can(node_id, 'contribute')) or gov_library.can(node_id, 'own')));

create function gov_library.versions_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.node_id <> old.node_id or new.version <> old.version or new.tenant_id <> old.tenant_id
     or new.created_by is distinct from old.created_by or new.created_at <> old.created_at then
    raise exception 'version identity is immutable' using errcode = '23514';
  end if;
  if old.status = 'superseded' then
    raise exception 'superseded version is final' using errcode = '23514';
  end if;
  if old.status = 'published' and (new.content <> old.content or new.status not in ('published', 'superseded')) then
    raise exception 'published version is immutable; create a new version' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger immutable before update on gov_library.node_versions
  for each row execute function gov_library.versions_immutable();

drop policy node_update on gov_library.nodes;
create policy node_update on gov_library.nodes for update to nordstyr_user
  using (tenant_id = app.current_tenant() and gov_library.can(id, 'own'))
  with check (tenant_id = app.current_tenant() and (
    (parent_id is not null and (gov_library.can(parent_id, 'own')
       or parent_id = (select n.parent_id from gov_library.nodes n where n.id = nodes.id)))
    or (parent_id is null and ((select n.parent_id from gov_library.nodes n where n.id = nodes.id) is null
       or app.has_permission('node.own', department_id)))));
