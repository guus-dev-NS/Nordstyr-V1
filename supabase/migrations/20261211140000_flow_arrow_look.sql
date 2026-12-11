-- Uiterlijk van pijlen in de schema-editor: label, vaste kanten en één knikpunt. Alleen weergave: de volgorde (sort_key),
-- takken en "pas na" blijven de betekenis voor get_context. Drie plekken: de volgordepijl die uit een onderdeel komt
-- (nodes.flow_look), een tak (flow_branches.look) en een "pas na" (flow_dependencies.look). Null = automatisch.
-- Vorm: {"label"?: tekst <= 80, "from"?: t|r|b|l, "to"?: t|r|b|l, "bx"?: getal, "by"?: getal} (bx en by samen).
create function gov_library.valid_look(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select p is null or (
    jsonb_typeof(p) = 'object'
    and not exists (select 1 from jsonb_object_keys(p) k where k not in ('label', 'from', 'to', 'bx', 'by'))
    and (not p ? 'label' or (jsonb_typeof(p->'label') = 'string' and char_length(p->>'label') <= 80))
    and (not p ? 'from' or p->>'from' in ('t', 'r', 'b', 'l'))
    and (not p ? 'to' or p->>'to' in ('t', 'r', 'b', 'l'))
    and (p ? 'bx') = (p ? 'by')
    and (not p ? 'bx' or (jsonb_typeof(p->'bx') = 'number' and jsonb_typeof(p->'by') = 'number')));
$$;

alter table gov_library.nodes add column flow_look jsonb constraint nodes_flow_look_valid check (gov_library.valid_look(flow_look));
alter table gov_library.flow_branches add column look jsonb constraint flow_branches_look_valid check (gov_library.valid_look(look));
alter table gov_library.flow_dependencies add column look jsonb constraint flow_dependencies_look_valid check (gov_library.valid_look(look));

-- Volgordepijl uit een onderdeel: zelfde recht als de plek (can_edit_flow).
create function gov_library.set_flow_look(p_node uuid, p_look jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not gov_library.can_edit_flow(p_node) then
    return false;
  end if;
  update gov_library.nodes set flow_look = p_look where id = p_node and tenant_id = app.current_tenant();
  return found;
end $$;

-- "Pas na": geen update-policy (zie dep_read), dus via deze functie: recht op de volgorde van node_id en zicht op after_id.
create function gov_library.set_dependency_look(p_dep uuid, p_look jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare d record;
begin
  select node_id, after_id into d from gov_library.flow_dependencies where id = p_dep and tenant_id = app.current_tenant();
  if not found or not gov_library.can_edit_flow(d.node_id)
    or not (gov_library.can(d.after_id, 'read') or gov_library.can(d.after_id, 'own')) then
    return false;
  end if;
  update gov_library.flow_dependencies set look = p_look where id = p_dep;
  return true;
end $$;

revoke all on function gov_library.set_flow_look(uuid, jsonb), gov_library.set_dependency_look(uuid, jsonb) from public;
grant execute on function gov_library.set_flow_look(uuid, jsonb), gov_library.set_dependency_look(uuid, jsonb) to nordstyr_user;
grant execute on function gov_library.valid_look(jsonb) to nordstyr_user;
