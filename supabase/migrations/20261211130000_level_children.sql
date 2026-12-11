-- Laagdefinitie in de module-data: welke laag mag onder deze (child_position) en heeft de laag een procesverloop (has_flow).
-- import_nodes leest dit, in plaats van position + 1 en position in (4, 5). Een andere methodiek vult dit anders in.
alter table gov_library.level_types
  add column child_position int generated always as (case when position < 5 then position + 1 end) stored,
  add column has_flow boolean generated always as (position >= 4) stored;

create or replace function gov_library.import_nodes(p_parent uuid, p_nodes jsonb, p_note text, inout p_flat jsonb)
language plpgsql security invoker set search_path = '' as $$
declare
  e jsonb; v_id uuid; v_level uuid; v_flow boolean;
begin
  select l.id, l.has_flow into v_level, v_flow from gov_library.level_types l
    where l.tenant_id = app.current_tenant()
      and l.position = (select pl.child_position from gov_library.nodes n join gov_library.level_types pl on pl.id = n.level_type_id
                        where n.id = p_parent);
  for e in select x from jsonb_array_elements(coalesce(p_nodes, '[]')) x loop
    if v_level is null then
      raise exception 'Deze boom is dieper dan de bibliotheek toestaat.' using errcode = '23514', hint = 'user';
    end if;
    insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, flow_kind, flow_lane, flow_parallel)
    values (app.current_tenant(), p_parent, v_level, left(trim(e ->> 'title'), 300), app.current_user_id(),
            case when v_flow and e ->> 'kind' = 'decision' then 'decision' else 'task' end,
            case when v_flow and e ->> 'lane' = 'side' then 'side' else 'main' end,
            v_flow and coalesce((e ->> 'parallel')::boolean, false))
    returning id into v_id;
    if coalesce(trim(e ->> 'text'), '') <> '' then
      insert into gov_library.node_versions (tenant_id, node_id, version, status, content, created_by, note, reviewed_at, reviewed_by)
      values (app.current_tenant(), v_id, 1, 'published', jsonb_build_object('format', 'markdown', 'text', e ->> 'text'),
              app.current_user_id(), p_note, now(), app.current_user_id());
    end if;
    p_flat := p_flat || jsonb_build_array(e || jsonb_build_object('id', v_id));
    p_flat := gov_library.import_nodes(v_id, e -> 'children', p_note, p_flat);
  end loop;
end $$;
