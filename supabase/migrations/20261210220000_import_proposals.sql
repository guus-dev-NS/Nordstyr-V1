-- Importvoorstel met een hele boom (10 dec 2026, besluit Guus: één voorstel, eigenaar keurt in één keer goed).
-- Het taalmodel levert een boom (Proces > Taak > Stap, beslispunten, tegelijk, pas na); de API controleert die en slaat
-- hem hier op. Niets komt in de bibliotheek tot de eigenaar van de doelpagina goedkeurt. Dan maakt
-- gov_library.apply_import (security invoker: gewone rechten van de eigenaar) alles in één transactie aan:
-- knopen op volgorde, gepubliceerde versies, takken en afhankelijkheden.
--
-- Boom (jsonb): { "nodes": [ { "key", "title", "text", "kind" task|decision, "lane" main|side, "parallel",
--   "branches": [ { "label", "kind" next|node|end, "target" (key van broer/zus), "end_label" } ],
--   "depends_on": [key], "children": [ ...zelfde vorm... ] } ], "open_questions": [text] }

create table gov_library.import_proposals (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null,
  parent_id     uuid not null,                       -- doelpagina (Kast, Proces of Taak); de boom komt eronder
  title         text not null check (length(trim(title)) between 1 and 300),
  tree          jsonb not null check (jsonb_typeof(tree -> 'nodes') = 'array'),
  applied_tree  jsonb,                               -- wat de eigenaar na aanpassen goedkeurde
  status        text not null default 'proposed' check (status in ('proposed', 'applied', 'rejected')),
  note          text check (length(note) <= 2000),
  review_note   text check (length(review_note) <= 2000),
  model         text check (length(model) <= 200),
  file_name     text check (length(file_name) between 1 and 200),
  mime_type     text check (length(mime_type) <= 200),
  size_bytes    int  check (size_bytes >= 0),
  sha256        text check (sha256 ~ '^[0-9a-f]{64}$'),
  storage_path  text check (storage_path like tenant_id::text || '/%'),
  root_ids      uuid[],
  created_by    uuid not null,
  created_at    timestamptz not null default now(),
  decided_by    uuid,
  decided_at    timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, parent_id) references gov_library.nodes (tenant_id, id) on delete cascade,
  foreign key (tenant_id, created_by) references app.users (tenant_id, id),
  foreign key (tenant_id, decided_by) references app.users (tenant_id, id),
  check (status <> 'rejected' or review_note is not null)
);
create index on gov_library.import_proposals (tenant_id, parent_id, status);
alter table gov_library.import_proposals enable row level security;
alter table gov_library.import_proposals force row level security;
create trigger audit after insert or update or delete on gov_library.import_proposals
  for each row execute function app.audit_row();

-- Zien: wie het voorstelde en de eigenaar van de doelpagina. Indienen: bijdrager op de doelpagina, als zichzelf.
-- Beslissen: eigenaar van de doelpagina. Geen delete: verdwijnt met de doelpagina.
create policy import_read on gov_library.import_proposals for select to nordstyr_user
  using (tenant_id = app.current_tenant() and (created_by = app.current_user_id() or gov_library.can(parent_id, 'own')));
create policy import_insert on gov_library.import_proposals for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and created_by = app.current_user_id() and status = 'proposed'
    and decided_by is null and root_ids is null and applied_tree is null and gov_library.can(parent_id, 'contribute'));
create policy import_update on gov_library.import_proposals for update to nordstyr_user
  using (tenant_id = app.current_tenant() and gov_library.can(parent_id, 'own'))
  with check (tenant_id = app.current_tenant() and gov_library.can(parent_id, 'own'));
grant select, insert, update on gov_library.import_proposals to nordstyr_user;

-- Alleen beslissen: van proposed naar applied/rejected; de rest ligt vast.
create function gov_library.import_proposal_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status <> 'proposed' or new.status = 'proposed'
     or (new.tenant_id, new.parent_id, new.title, new.tree, new.note, new.model, new.created_by, new.created_at,
         new.file_name, new.storage_path, new.sha256)
        is distinct from
        (old.tenant_id, old.parent_id, old.title, old.tree, old.note, old.model, old.created_by, old.created_at,
         old.file_name, old.storage_path, old.sha256) then
    raise exception 'Over dit importvoorstel is al beslist.' using errcode = '23514', hint = 'user';
  end if;
  new.decided_by := app.current_user_id();
  new.decided_at := now();
  return new;
end $$;
create trigger guard before update on gov_library.import_proposals
  for each row execute function gov_library.import_proposal_guard();

-- Knopen van één laag aanmaken (recursief). Volgorde = volgorde in de boom (nieuwe knoop komt achteraan).
-- p_flat verzamelt elk element met zijn nieuwe id, voor de takken en afhankelijkheden daarna.
create function gov_library.import_nodes(p_parent uuid, p_nodes jsonb, p_note text, inout p_flat jsonb)
language plpgsql security invoker set search_path = '' as $$
declare
  e jsonb; v_id uuid; v_level uuid; v_pos int;
begin
  select l.id, l.position into v_level, v_pos from gov_library.level_types l
    where l.tenant_id = app.current_tenant()
      and l.position = (select pl.position + 1 from gov_library.nodes n join gov_library.level_types pl on pl.id = n.level_type_id
                        where n.id = p_parent);
  for e in select x from jsonb_array_elements(coalesce(p_nodes, '[]')) x loop
    if v_level is null then
      raise exception 'Deze boom is dieper dan de bibliotheek toestaat.' using errcode = '23514', hint = 'user';
    end if;
    insert into gov_library.nodes (tenant_id, parent_id, level_type_id, title, owner_user_id, flow_kind, flow_lane, flow_parallel)
    values (app.current_tenant(), p_parent, v_level, left(trim(e ->> 'title'), 300), app.current_user_id(),
            case when v_pos in (4, 5) and e ->> 'kind' = 'decision' then 'decision' else 'task' end,
            case when v_pos in (4, 5) and e ->> 'lane' = 'side' then 'side' else 'main' end,
            v_pos in (4, 5) and coalesce((e ->> 'parallel')::boolean, false))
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

-- Goedkeuren: eigenaar van de doelpagina. p_tree = aangepaste boom (null = zoals voorgesteld).
-- Geeft de ids van de bovenste nieuwe knopen, of null als het voorstel niet (meer) beslisbaar is (= 404).
create function gov_library.apply_import(p_id uuid, p_tree jsonb default null) returns uuid[]
language plpgsql security invoker set search_path = '' as $$
declare
  p gov_library.import_proposals; v_tree jsonb; v_flat jsonb := '[]'; v_keys jsonb := '{}'; e jsonb; b jsonb; d text;
  v_roots uuid[]; v_note text; v_first uuid;
begin
  select * into p from gov_library.import_proposals where id = p_id and tenant_id = app.current_tenant() for update;
  if p.id is null or p.status <> 'proposed' or not gov_library.can(p.parent_id, 'own') then
    return null;
  end if;
  v_tree := coalesce(p_tree, p.tree);
  if jsonb_typeof(v_tree -> 'nodes') is distinct from 'array' or jsonb_array_length(v_tree -> 'nodes') = 0 then
    raise exception 'Het importvoorstel is leeg.' using errcode = '23514', hint = 'user';
  end if;
  v_note := left(coalesce(p.note, 'Geïmporteerd'), 2000);
  v_flat := gov_library.import_nodes(p.parent_id, v_tree -> 'nodes', v_note, v_flat);

  for e in select x from jsonb_array_elements(v_flat) x loop
    if e ? 'key' then v_keys := v_keys || jsonb_build_object(e ->> 'key', e ->> 'id'); end if;
  end loop;

  -- Takken (onbekend doel = doorgaan) en afhankelijkheden (onbekende sleutel = overslaan).
  for e in select x from jsonb_array_elements(v_flat) x loop
    if (select flow_kind from gov_library.nodes where id = (e ->> 'id')::uuid) = 'decision' then
      for b in select x from jsonb_array_elements(coalesce(e -> 'branches', '[]')) x loop
        insert into gov_library.flow_branches (tenant_id, decision_id, label, kind, target_id, end_label)
        values (app.current_tenant(), (e ->> 'id')::uuid, left(trim(b ->> 'label'), 100),
                case when b ->> 'kind' = 'node' and v_keys ? (b ->> 'target') then 'node'
                     when b ->> 'kind' = 'end' then 'end' else 'next' end,
                case when b ->> 'kind' = 'node' then (v_keys ->> (b ->> 'target'))::uuid end,
                case when b ->> 'kind' = 'end' then nullif(left(trim(coalesce(b ->> 'end_label', '')), 100), '') end)
        on conflict do nothing;
      end loop;
    end if;
    for d in select jsonb_array_elements_text(coalesce(e -> 'depends_on', '[]')) loop
      if v_keys ? d and v_keys ->> d <> e ->> 'id' then
        insert into gov_library.flow_dependencies (tenant_id, node_id, after_id)
        values (app.current_tenant(), (e ->> 'id')::uuid, (v_keys ->> d)::uuid) on conflict do nothing;
      end if;
    end loop;
  end loop;

  select array_agg((x ->> 'id')::uuid order by i) into v_roots
    from jsonb_array_elements(v_flat) with ordinality t(x, i)
    where (select parent_id from gov_library.nodes where id = (x ->> 'id')::uuid) = p.parent_id;

  -- Origineel bestand hoort bij de eerste nieuwe pagina met inhoud.
  if p.storage_path is not null then
    select v.node_id into v_first from gov_library.node_versions v
      where v.node_id = any(v_roots) and v.version = 1 order by array_position(v_roots, v.node_id) limit 1;
    if v_first is not null then
      insert into gov_library.version_sources (tenant_id, node_id, version, file_name, mime_type, size_bytes, sha256, storage_path, created_by)
      values (app.current_tenant(), v_first, 1, p.file_name, coalesce(p.mime_type, 'application/octet-stream'),
              coalesce(p.size_bytes, 0), p.sha256, p.storage_path, app.current_user_id());
    end if;
  end if;

  update gov_library.import_proposals set status = 'applied', applied_tree = v_tree, root_ids = v_roots where id = p_id;
  return v_roots;
end $$;

revoke execute on function gov_library.import_nodes(uuid, jsonb, text, jsonb), gov_library.apply_import(uuid, jsonb) from public;
grant execute on function gov_library.import_nodes(uuid, jsonb, text, jsonb), gov_library.apply_import(uuid, jsonb) to nordstyr_user;
