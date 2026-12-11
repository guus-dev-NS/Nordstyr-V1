-- Vrije plek van een blok in de schema-editor. De volgorde (sort_key) blijft de bron voor get_context en de lijst;
-- x/y zijn alleen weergave (null = automatisch geplaatst door elkjs).
alter table gov_library.nodes add column flow_x real, add column flow_y real,
  add constraint nodes_flow_pos_pair check ((flow_x is null) = (flow_y is null));

create function gov_library.set_flow_pos(p_node uuid, p_x real, p_y real) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not gov_library.can_edit_flow(p_node) then
    return false;
  end if;
  update gov_library.nodes set flow_x = p_x, flow_y = p_y where id = p_node and tenant_id = app.current_tenant();
  return found;
end $$;
revoke all on function gov_library.set_flow_pos(uuid, real, real) from public;
grant execute on function gov_library.set_flow_pos(uuid, real, real) to nordstyr_user;
