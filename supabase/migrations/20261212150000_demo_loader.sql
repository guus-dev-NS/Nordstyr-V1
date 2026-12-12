-- Demodataset laden (ontwerp "Demodataset en laad-/wisfunctie", PR 3: loader). Bouwt voort op 20261212120000_demo_tenant.
-- Werking:
--  1. app.platform_demo_stage(actor, tenant, pakket): controleert en zet het pakket klaar als staging-rijen per fase,
--     met alle sleutels al omgezet naar ids (app.demo_uuid) en verbanden al naar module + id. Tijdstip = ankerpunt.
--  2. app.platform_demo_step(actor, tenant, n): laadt de volgende n rijen van de huidige fase in één transactie
--     (idempotent: vaste ids, on conflict do nothing). De API roept dit herhaald aan (Edge-limieten).
--  3. Laatste fase: één keer toegangsherberekening (app.notify_access_change), status ready, staging weg.
-- Alleen in een demotenant en alleen voor platformbeheer. Tijdens een stap staat app.demo_load = tenant:
--  - statement-triggers slaan de toegangsherberekening over (anders kost elke batch een volledige herberekening);
--  - de audit-trigger schrijft niets (de laadactie staat in app.platform_demo_events; demo-historie volgt als inhoud);
--  - nieuwe verbanden mogen direct actief zijn (zoals een eigenaar ze goedkeurde).
-- Elke uitzondering controleert opnieuw dat de tenant is_demo is: een gezette instelling alleen opent niets in een echte tenant.

-- ---------------------------------------------------------------------------
-- Laadstatus en staging (platform, geen policies en geen grants: alleen via security-definerfuncties)
-- ---------------------------------------------------------------------------
create table app.demo_loads (
  tenant_id    uuid primary key references app.tenants (id) on delete cascade,
  pack         text not null,
  version      int  not null,
  status       text not null check (status in ('loading', 'failed', 'ready')),
  phase        int  not null default 1,
  cursor       int  not null default 0,
  totals       jsonb not null default '{}',   -- {"1": n, ...} rijen per fase
  skipped      jsonb not null default '{}',   -- wat het pakket had maar dit schema (nog) niet kent, bijv. verbandsoorten
  hooks        jsonb not null default '{}',   -- demo_hooks uit het pakket, sleutels omgezet naar ids
  source       jsonb not null,                -- het pakket zelf, voor "terug naar beginstand"
  anchor       timestamptz not null,          -- relatieve tijden ("-45d") tellen vanaf hier
  error        text,
  started_by   uuid not null,                 -- auth-id van de platformbeheerder
  started_at   timestamptz not null default now(),
  finished_at  timestamptz
);
alter table app.demo_loads enable row level security;
alter table app.demo_loads force  row level security;
comment on table app.demo_loads is 'Welke demoset in een demotenant zit en hoe ver het laden is. Alleen platform.';

create table app.demo_load_rows (
  tenant_id uuid not null references app.demo_loads (tenant_id) on delete cascade,
  phase     int  not null,
  seq       int  not null,
  kind      text not null,
  data      jsonb not null,
  primary key (tenant_id, phase, seq)
);
alter table app.demo_load_rows enable row level security;
alter table app.demo_load_rows force  row level security;
comment on table app.demo_load_rows is 'Staging van een demopakket tijdens het laden; leeg zodra het pakket geladen is. Alleen platform.';

alter table app.platform_demo_events drop constraint platform_demo_events_action_check;
alter table app.platform_demo_events add constraint platform_demo_events_action_check
  check (action in ('create', 'reset', 'load'));

-- ---------------------------------------------------------------------------
-- Hulpfuncties
-- ---------------------------------------------------------------------------
-- Vaste id per tenant en sleutel (zelfde pakket = zelfde ids = idempotent laden).
create function app.demo_uuid(p_tenant uuid, p_key text) returns uuid
language sql immutable set search_path = ''
as $$ select md5(p_tenant::text || '/' || p_key)::uuid $$;

-- Relatieve tijd ("-45d", "+5d", "-3h", "-20m") vanaf het ankerpunt; null blijft null.
create function app.demo_rel(p_anchor timestamptz, p_rel text) returns timestamptz
language plpgsql immutable set search_path = ''
as $$
declare m text[];
begin
  if p_rel is null or p_rel = '' then return null; end if;
  m := regexp_match(p_rel, '^([+-]?[0-9]{1,5})([dhm])$');
  if m is null then
    raise exception 'onbekende relatieve tijd: %', p_rel using errcode = '22023';
  end if;
  return p_anchor + m[1]::int * case m[2] when 'd' then interval '1 day' when 'h' then interval '1 hour' else interval '1 minute' end;
end $$;

-- Waar als deze transactie nu een demopakket in deze tenant laadt (en de tenant echt een demotenant is).
create function app.demo_loading(p_tenant uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_tenant is not null and current_setting('app.demo_load', true) = p_tenant::text
     and exists (select 1 from app.tenants t where t.id = p_tenant and t.is_demo)
$$;

-- Waar als deze transactie een demotenant leegmaakt (platform_demo_reset): herberekenen heeft dan geen zin.
create function app.demo_purging(p_tenant uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_tenant is not null and current_setting('app.purge_tenant', true) = p_tenant::text
     and exists (select 1 from app.tenants t where t.id = p_tenant and t.is_demo)
$$;

-- ---------------------------------------------------------------------------
-- Bestaande functies: alleen een demo-uitzondering erbij, verder ongewijzigd
-- ---------------------------------------------------------------------------
create or replace function app.notify_access_change(p_tenant uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare s text;
begin
  if app.demo_loading(p_tenant) or app.demo_purging(p_tenant) then
    return;   -- demopakket laden: één herberekening aan het eind (platform_demo_step); demotenant wissen: niets te doen
  end if;
  for s in
    select m.schema_name from app.tenant_modules tm join app.modules m on m.code = tm.module_code
    where tm.tenant_id = p_tenant and tm.enabled and m.schema_name is not null
      and to_regprocedure(format('%I.on_access_change(uuid)', m.schema_name)) is not null
  loop
    execute format('select %I.on_access_change($1)', s) using p_tenant;
  end loop;
end $$;

create or replace function gov_library.nodes_recompute_upd() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare t uuid;
begin
  for t in
    select distinct n.tenant_id from new_rows n join old_rows o on o.id = n.id
    where (n.tenant_id, n.parent_id, n.owner_user_id, n.department_id, n.org_level_id, n.inherit, n.visible_upward)
      is distinct from (o.tenant_id, o.parent_id, o.owner_user_id, o.department_id, o.org_level_id, o.inherit, o.visible_upward)
  loop
    if not (app.demo_loading(t) or app.demo_purging(t)) then
      perform gov_library.recompute_access(t);
    end if;
  end loop;
  return null;
end $$;

create or replace function gov_library.trigger_recompute() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare t uuid;
begin
  for t in execute format(
    'select distinct tenant_id from %s',
    case tg_op when 'DELETE' then 'old_rows' else 'new_rows' end)
  loop
    if not (app.demo_loading(t) or app.demo_purging(t)) then
      perform gov_library.recompute_access(t);
    end if;
  end loop;
  return null;
end $$;

create or replace function app.audit_row() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  r      jsonb := to_jsonb(coalesce(new, old));
  tenant uuid  := coalesce((r ->> 'tenant_id')::uuid, case when tg_table_name = 'tenants' then (r ->> 'id')::uuid end);
begin
  if tenant::text = current_setting('app.purge_tenant', true) then
    return null;   -- tenant wordt gewist: geen nieuwe auditregels
  end if;
  if tenant::text = current_setting('app.demo_load', true) and app.demo_loading(tenant) then
    return null;   -- demopakket laden: staat als één regel in app.platform_demo_events
  end if;
  insert into app.audit_log (tenant_id, actor_user_id, action, object_table, object_id, before, after)
  values (
    tenant,
    app.current_user_id(),
    lower(tg_op),
    tg_table_schema || '.' || tg_table_name,
    coalesce(r ->> 'id', r ->> 'role_id', r ->> 'group_id', r ->> 'module_code'),
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end
  );
  return null;
end $$;

create or replace function app.links_fill() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if app.demo_loading(new.tenant_id) then
      return new;   -- demopakket: verband komt binnen zoals de eigenaar het besliste (status, beslisser, tijd)
    end if;
    new.proposed_by := app.current_user_id();
    new.proposed_at := now();
    new.status := 'proposed';
    new.decided_by := null; new.decided_at := null; new.review_note := null;
    return new;
  end if;
  if (new.tenant_id, new.from_module, new.from_id, new.to_module, new.to_id, new.kind, new.origin, new.proposed_by, new.proposed_at)
     is distinct from (old.tenant_id, old.from_module, old.from_id, old.to_module, old.to_id, old.kind, old.origin, old.proposed_by, old.proposed_at) then
    raise exception 'Bron, doel en soort van een verband liggen vast; trek het in en stel een nieuw voor.' using errcode = '23514', hint = 'user';
  end if;
  if new.status = old.status then
    -- Alleen de toelichting, en alleen door de voorsteller zolang het een voorstel is.
    if old.status <> 'proposed' or old.proposed_by is distinct from app.current_user_id()
       or new.review_note is distinct from old.review_note or new.decided_by is distinct from old.decided_by
       or new.decided_at is distinct from old.decided_at then
      raise exception 'Dit verband kun je niet wijzigen.' using errcode = '23514', hint = 'user';
    end if;
    return new;
  end if;
  -- Overgangen. Bron-eigenaar beslist; doel-eigenaar mag alleen bezwaar maken op een actief verband.
  if (old.status, new.status) in (('proposed', 'active'), ('proposed', 'rejected'), ('objected', 'active'),
                                  ('objected', 'retired'), ('active', 'retired')) then
    if not app.link_owns(old.from_module, old.from_id) then
      raise exception 'Alleen de eigenaar van de bron beslist over dit verband.' using errcode = '23514', hint = 'user';
    end if;
  elsif (old.status, new.status) = ('active', 'objected') then
    if not app.link_owns(old.to_module, old.to_id) then
      raise exception 'Alleen de eigenaar van het doel kan bezwaar maken.' using errcode = '23514', hint = 'user';
    end if;
  else
    raise exception 'Deze statuswijziging kan niet (% naar %).', old.status, new.status using errcode = '23514', hint = 'user';
  end if;
  new.decided_by := app.current_user_id();
  new.decided_at := now();
  return new;
end $$;

create or replace function app.deliveries_fill() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if app.demo_loading(new.tenant_id) then
    return new;   -- demopakket: historisch leveringslog met eigen tijd en naam van de AI-toepassing
  end if;
  new.at := now();
  new.client_name := null;
  if new.client_id is not null and to_regclass('auth.oauth_clients') is not null then
    execute 'select left(client_name, 200) from auth.oauth_clients where id = $1' into new.client_name using new.client_id;
  end if;
  return new;
end $$;

-- Toegangsherberekening: zelfde regels, alleen de grant-join anders (geneste lus over het pad werd kwadratisch;
-- met de demoset van 19k knopen 85 s). Uitkomst gelijk: grant op knoop of voorouder in het (geërfde) pad.
create or replace function gov_library.recompute_access(p_tenant uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  delete from gov_library.effective_access where tenant_id = p_tenant;

  insert into gov_library.effective_access (tenant_id, user_id, node_id, permission)
  with recursive
  dept_closure as (
    select d.id as anc, d.id as dept from app.departments d where d.tenant_id = p_tenant
    union all
    select c.anc, d.id from app.departments d join dept_closure c on d.parent_id = c.dept
    where d.tenant_id = p_tenant
  ),
  tree as (
    select n.id, n.department_id as dept, l.rank as lrank, n.visible_upward as vu, array[n.id] as path
    from gov_library.nodes n left join app.org_levels l on l.id = n.org_level_id
    where n.tenant_id = p_tenant and n.parent_id is null
    union all
    select c.id, coalesce(c.department_id, t.dept), coalesce(l.rank, t.lrank), c.visible_upward and t.vu,
           case when c.inherit then t.path || c.id else array[c.id] end
    from gov_library.nodes c join tree t on c.parent_id = t.id
    left join app.org_levels l on l.id = c.org_level_id
  ),
  assign as (
    select ur.user_id, ur.department_id as adept, l.rank as arank, ur.role_id, rp.scope,
           case rp.permission_code when 'node.read' then 1 when 'node.contribute' then 2 else 3 end as plevel
    from app.user_roles ur
    join app.users u on u.id = ur.user_id and u.status = 'active'
    join app.role_permissions rp on rp.tenant_id = ur.tenant_id and rp.role_id = ur.role_id
    left join app.org_levels l on l.id = ur.org_level_id
    where ur.tenant_id = p_tenant and rp.permission_code in ('node.read', 'node.contribute', 'node.own')
  ),
  max_role as (
    select user_id, max(plevel) as plevel from assign group by user_id
  ),
  via_role as (
    select a.user_id, t.id as node_id,
           max(case
                 when a.scope = 'organization' or a.adept is null
                   or (a.scope = 'own_department' and t.dept = a.adept)
                   or (a.scope = 'department_tree'
                       and exists (select 1 from dept_closure dc where dc.anc = a.adept and dc.dept = t.dept))
                 then a.plevel
                 else 1
               end) as plevel
    from assign a join tree t on
      (a.scope = 'organization' or a.adept is null
        or (t.dept is not null and a.scope = 'own_department' and t.dept = a.adept)
        or (t.dept is not null and a.scope = 'department_tree'
            and exists (select 1 from dept_closure dc where dc.anc = a.adept and dc.dept = t.dept))
        or (t.dept is not null and a.scope = 'department_tree'
            and exists (select 1 from dept_closure dc where dc.anc = t.dept and dc.dept = a.adept)))
      and (t.lrank is null
        or (a.arank is not null and (a.arank = t.lrank or (t.vu and a.arank < t.lrank))))
    group by a.user_id, t.id
  ),
  subjects as (
    select u.id as user_id, 'user'::text as stype, u.id as sid, null::int as arank
    from app.users u where u.tenant_id = p_tenant and u.status = 'active'
    union all
    select gm.user_id, 'group', gm.group_id, null from app.group_members gm where gm.tenant_id = p_tenant
    union all
    select a.user_id, 'role', a.role_id, null from assign a
    union all
    select ur.user_id, 'department', dc.anc, l.rank
    from app.user_roles ur
    join dept_closure dc on dc.dept = ur.department_id
    left join app.org_levels l on l.id = ur.org_level_id
    where ur.tenant_id = p_tenant
  ),
  via_grant as (
    select s.user_id, t.id as node_id,
           max(case g.permission when 'read' then 1 when 'contribute' then 2 else 3 end) as plevel
    from tree t
    cross join lateral unnest(t.path) as tp(node_id)   -- hash join i.p.v. = any(path): bij 20k knopen 85 s -> < 1 s
    join gov_library.grants g on g.tenant_id = p_tenant and g.node_id = tp.node_id
    join subjects s on s.stype = g.subject_type and s.sid = g.subject_id
      and (g.min_level_rank is null or (s.arank is not null and s.arank <= g.min_level_rank))
    group by s.user_id, t.id
  ),
  via_owner as (
    select n.owner_user_id as user_id, t.id as node_id, 3 as plevel
    from tree t join gov_library.nodes n on n.id = any (t.path) and n.owner_user_id is not null
  ),
  combined as (
    select user_id, node_id, plevel from via_role
    union all
    select g.user_id, g.node_id, least(g.plevel, m.plevel) from via_grant g join max_role m using (user_id)
    union all
    select user_id, node_id, plevel from via_owner
  ),
  best as (
    select c.user_id, c.node_id, max(c.plevel) as plevel
    from combined c join app.users u on u.id = c.user_id and u.status = 'active'
    group by c.user_id, c.node_id
  )
  select p_tenant, b.user_id, b.node_id, p.name
  from best b
  join (values (1, 'read'), (2, 'contribute'), (3, 'own')) as p(lvl, name) on p.lvl <= b.plevel;
$function$;

-- ---------------------------------------------------------------------------
-- Fasen
-- ---------------------------------------------------------------------------
create function app.demo_phase_name(p int) returns text
language sql immutable set search_path = ''
as $$ select (array['organisatie', 'kennisbank', 'flow', 'richtlijnen', 'verbanden', 'activiteit', 'afronden'])[p] $$;

-- Toegestane verbandsoorten volgens het schema van nu (de lijst groeit mee met migraties op app.links).
create function app.demo_link_kinds() returns text[]
language sql stable set search_path = ''
as $$
  select coalesce(array_agg(m[1]), '{}') from pg_constraint c,
    lateral regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m
  where c.conrelid = 'app.links'::regclass and c.conname = 'links_kind_check'
$$;

-- ---------------------------------------------------------------------------
-- 1. Klaarzetten
-- ---------------------------------------------------------------------------
create function app.platform_demo_stage(p_actor uuid, p_tenant uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t uuid := p_tenant; v_load app.demo_loads; v_kinds text[] := app.demo_link_kinds();
  v_agents text[]; v_nodes text[]; v_items text[]; v_users text[]; v_hooks jsonb; v_skipped jsonb := '{}';
  v_root uuid; v_admin uuid;
begin
  perform app.platform_demo_require_admin(p_actor);
  if not exists (select 1 from app.tenants where id = t and is_demo) then
    raise exception 'only a demo tenant can be loaded' using errcode = '42501';
  end if;
  if jsonb_typeof(p) <> 'object' or (p ->> 'format') is distinct from '1' then
    raise exception 'Onbekend pakketformaat (verwacht format 1).' using errcode = '22023', hint = 'user';
  end if;
  if coalesce(p ->> 'pack', '') !~ '^[a-z0-9][a-z0-9_-]{0,49}$' or jsonb_typeof(p -> 'version') <> 'number' then
    raise exception 'Pakket mist naam of versie.' using errcode = '22023', hint = 'user';
  end if;
  if not exists (select 1 from app.tenant_modules where tenant_id = t and module_code = 'gov_library' and enabled) then
    raise exception 'De demotenant heeft de kennisbankmodule niet aan.' using errcode = '22023', hint = 'user';
  end if;

  select * into v_load from app.demo_loads where tenant_id = t for update;
  if found and (v_load.status = 'ready' or (v_load.pack, v_load.version) is distinct from (p ->> 'pack', (p ->> 'version')::int)) then
    raise exception 'Er staat al een set in deze demotenant. Zet hem eerst terug naar de beginstand.' using errcode = '55000', hint = 'user';
  end if;
  if not found and (exists (select 1 from gov_library.nodes where tenant_id = t)
                    or exists (select 1 from ref_data.cabinets where tenant_id = t)) then
    raise exception 'De demotenant is niet leeg. Zet hem eerst terug naar de beginstand.' using errcode = '55000', hint = 'user';
  end if;

  perform gov_library.on_enable(t);   -- ladder (idempotent; na een reset kan hij ontbreken)
  select id into v_root from app.departments where tenant_id = t and parent_id is null;
  select ur.user_id into v_admin from app.user_roles ur join app.roles r on r.id = ur.role_id
   where ur.tenant_id = t and r.name = 'Tenantbeheerder' and r.is_system order by ur.created_at limit 1;

  select coalesce(array_agg(x ->> 'key'), '{}') into v_agents from jsonb_array_elements(coalesce(p #> '{org,agents}', '[]')) x;
  select coalesce(array_agg(x ->> 'key'), '{}') into v_users  from jsonb_array_elements(coalesce(p #> '{org,users}', '[]')) x;
  select coalesce(array_agg(x ->> 'key'), '{}') into v_nodes  from jsonb_array_elements(coalesce(p #> '{library,nodes}', '[]')) x;
  select coalesce(array_agg(k), '{}') into v_items from (
    select x ->> 'key' k from jsonb_array_elements(coalesce(p #> '{reference,items}', '[]')) x
    union all select x ->> 'key' from jsonb_array_elements(coalesce(p #> '{landscape,systems}', '[]')) x
    union all select x ->> 'key' from jsonb_array_elements(coalesce(p #> '{landscape,data_objects}', '[]')) x) s;

  delete from app.demo_load_rows where tenant_id = t;
  insert into app.demo_loads as l (tenant_id, pack, version, status, phase, cursor, anchor, started_by, source)
  values (t, p ->> 'pack', (p ->> 'version')::int, 'loading', 1, 0, now(), p_actor, p)
  on conflict (tenant_id) do update set status = 'loading', phase = 1, cursor = 0, anchor = now(), source = p,
    started_by = p_actor, started_at = now(), finished_at = null, error = null;

  -- Fase 1: afdelingen, mensen (+ rol), agents
  insert into app.demo_load_rows (tenant_id, phase, seq, kind, data)
  select t, 1, row_number() over (order by g, o), k, d from (
    select 1 g, o, 'department' k, jsonb_build_object('id', app.demo_uuid(t, 'dept:' || (x ->> 'key')), 'parent_id', v_root,
           'name', x ->> 'name') d
    from jsonb_array_elements(coalesce(p #> '{org,departments}', '[]')) with ordinality a(x, o)
    union all
    select 2, o, 'user', jsonb_build_object('id', app.demo_uuid(t, 'user:' || (x ->> 'key')), 'name', x ->> 'name',
           'email', x ->> 'email', 'department_id', app.demo_uuid(t, 'dept:' || (x ->> 'department')),
           'role', case x ->> 'role' when 'manager' then 'Eigenaar' else 'Bijdrager' end,
           'rank', case x ->> 'role' when 'manager' then 2 else 4 end)
    from jsonb_array_elements(coalesce(p #> '{org,users}', '[]')) with ordinality a(x, o)
    union all
    select 3, o, 'agent', jsonb_build_object('id', app.demo_uuid(t, 'agent:' || (x ->> 'key')), 'name', x ->> 'name',
           'description', x ->> 'purpose')
    from jsonb_array_elements(coalesce(p #> '{org,agents}', '[]')) with ordinality a(x, o)) s;

  -- Fase 2: knopen per laag (ouders altijd eerder), met versie, eigenaar, uitvoerder en zichtbaarheid
  insert into app.demo_load_rows (tenant_id, phase, seq, kind, data)
  select t, 2, row_number() over (order by array_position(array['afdeling', 'proces', 'taak', 'stap'], x ->> 'level'), o), 'node',
    jsonb_build_object(
      'id', app.demo_uuid(t, 'node:' || (x ->> 'key')),
      'parent_id', case when x ->> 'parent' is not null then app.demo_uuid(t, 'node:' || (x ->> 'parent')) end,
      'pos', array_position(array['afdeling', 'proces', 'taak', 'stap'], x ->> 'level') + 1,
      'title', x ->> 'title', 'text', coalesce(x ->> 'text', ''),
      -- volgorde onder de ouder = volgorde in het pakket; vaste sleutels (3 tekens base36 + 'i') zodat de trigger
      -- niet per rij alle broers/zussen hoeft te zoeken (dat werd kwadratisch bij 20k knopen)
      'sort_key', (select string_agg(substr('0123456789abcdefghijklmnopqrstuvwxyz', ((so / pow(36, e)::int) % 36 + 1)::int, 1), '' order by e desc)
                   from generate_series(0, 2) e) || 'i',
      'department_id', case when x ->> 'parent' is null then app.demo_uuid(t, 'dept:' || (x ->> 'department')) end,
      'owner_id', case when x ->> 'owner' is not null then app.demo_uuid(t, 'user:' || (x ->> 'owner')) end,
      'perf_user', case when (x ->> 'performer') = any (v_users) then app.demo_uuid(t, 'user:' || (x ->> 'performer')) end,
      'perf_agent', case when (x ->> 'performer') = any (v_agents) then app.demo_uuid(t, 'agent:' || (x ->> 'performer')) end,
      'tenant_wide', coalesce(x ->> 'visibility', '') = 'tenant',
      'flow_kind', coalesce(x ->> 'flow_kind', 'task'), 'lane', coalesce(x ->> 'lane', 'main'),
      'published_at', app.demo_rel(now(), x ->> 'published_at'), 'review_due', app.demo_rel(now(), x ->> 'review_due'))
  from (select x, o, row_number() over (partition by x ->> 'parent' order by o) as so
        from jsonb_array_elements(coalesce(p #> '{library,nodes}', '[]')) with ordinality a(x, o)) n;

  -- Fase 3: takken, tegelijk, pas-na
  insert into app.demo_load_rows (tenant_id, phase, seq, kind, data)
  select t, 3, row_number() over (order by g, o), k, d from (
    select 1 g, o, 'branch' k, jsonb_build_object('id', app.demo_uuid(t, 'branch:' || (x ->> 'node') || '#' || o),
           'decision_id', app.demo_uuid(t, 'node:' || (x ->> 'node')), 'label', x ->> 'label', 'kind', x ->> 'kind',
           'target_id', case when x ->> 'target' is not null then app.demo_uuid(t, 'node:' || (x ->> 'target')) end,
           'end_label', x ->> 'end_label') d
    from jsonb_array_elements(coalesce(p #> '{flow,branches}', '[]')) with ordinality a(x, o)
    union all
    select 2, o, 'parallel', jsonb_build_object('id', app.demo_uuid(t, 'node:' || (x ->> 'node')))
    from jsonb_array_elements(coalesce(p #> '{flow,parallel}', '[]')) with ordinality a(x, o)
    union all
    select 3, o, 'dependency', jsonb_build_object('id', app.demo_uuid(t, 'dep:' || (x ->> 'node') || '>' || (x ->> 'after')),
           'node_id', app.demo_uuid(t, 'node:' || (x ->> 'node')), 'after_id', app.demo_uuid(t, 'node:' || (x ->> 'after')))
    from jsonb_array_elements(coalesce(p #> '{flow,dependencies}', '[]')) with ordinality a(x, o)) s;

  -- Fase 4: richtlijnen & bronnen (kasten, onderwerpen) en het systeemlandschap (systemen vóór dataobjecten)
  insert into app.demo_load_rows (tenant_id, phase, seq, kind, data)
  select t, 4, row_number() over (order by g, o), k, d from (
    select 1 g, o, 'cabinet' k, jsonb_build_object('id', app.demo_uuid(t, 'cab:' || (c ->> 'key')), 'name', c ->> 'name',
           'category', coalesce(c ->> 'category', 'other'), 'confidential', coalesce((c ->> 'confidential')::boolean, false),
           'owner_id', coalesce(
             (select app.demo_uuid(t, 'user:' || (i ->> 'owner')) from jsonb_array_elements(coalesce(p #> '{reference,items}', '[]')) i
               where i ->> 'cabinet' = c ->> 'key' and i ->> 'owner' is not null limit 1),
             (select app.demo_uuid(t, 'user:' || (i ->> 'owner')) from jsonb_array_elements(coalesce(p #> '{landscape,systems}', '[]')) i
               where c ->> 'key' = p #>> '{landscape,cabinet,key}' and i ->> 'owner' is not null limit 1),
             v_admin)) d
    from (select c, o from jsonb_array_elements(coalesce(p #> '{reference,cabinets}', '[]')) with ordinality a(c, o)
          union all
          select p #> '{landscape,cabinet}', 100000 where p #> '{landscape,cabinet}' is not null
            and not exists (select 1 from jsonb_array_elements(coalesce(p #> '{reference,cabinets}', '[]')) c
                             where c ->> 'key' = p #>> '{landscape,cabinet,key}')) cs
    union all
    select 2, o, 'item', jsonb_build_object('id', app.demo_uuid(t, 'item:' || (x ->> 'key')),
           'cabinet_id', app.demo_uuid(t, 'cab:' || (x ->> 'cabinet')), 'title', x ->> 'name', 'kind', 'topic', 'is_nordstyr', false,
           'owner_id', case when x ->> 'owner' is not null then app.demo_uuid(t, 'user:' || (x ->> 'owner')) end,
           'content', case when coalesce(x ->> 'text', '') <> '' then jsonb_build_object('format', 'markdown', 'text', x ->> 'text') end)
    from jsonb_array_elements(coalesce(p #> '{reference,items}', '[]')) with ordinality a(x, o)
    union all
    select 3, o, 'item', jsonb_build_object('id', app.demo_uuid(t, 'item:' || (x ->> 'key')),
           'cabinet_id', app.demo_uuid(t, 'cab:' || (p #>> '{landscape,cabinet,key}')), 'title', x ->> 'name', 'kind', 'system',
           'is_nordstyr', coalesce((x ->> 'is_nordstyr')::boolean, false),
           'owner_id', case when x ->> 'owner' is not null then app.demo_uuid(t, 'user:' || (x ->> 'owner')) end,
           'content', jsonb_build_object('text', coalesce(x ->> 'role', ''), 'system', jsonb_build_object(
             'catalog_name', x ->> 'catalog_name', 'vendor', x ->> 'vendor', 'layer', x ->> 'layer', 'role', x ->> 'role',
             'hosting', x ->> 'hosting', 'eu', x -> 'eu', 'status', x ->> 'status')))
    from jsonb_array_elements(coalesce(p #> '{landscape,systems}', '[]')) with ordinality a(x, o)
    union all
    select 4, o, 'item', jsonb_build_object('id', app.demo_uuid(t, 'item:' || (x ->> 'key')),
           'cabinet_id', app.demo_uuid(t, 'cab:' || (p #>> '{landscape,cabinet,key}')), 'title', x ->> 'name', 'kind', 'data_object',
           'is_nordstyr', false,
           'owner_id', case when x ->> 'owner' is not null then app.demo_uuid(t, 'user:' || (x ->> 'owner')) end,
           'content', jsonb_build_object('text', coalesce(x ->> 'description', ''), 'data_object', jsonb_build_object(
             'description', x ->> 'description',
             'source_system', case when x ->> 'source_system' is not null then app.demo_uuid(t, 'item:' || (x ->> 'source_system')) end)))
    from jsonb_array_elements(coalesce(p #> '{landscape,data_objects}', '[]')) with ordinality a(x, o)) s;

  -- Fase 5: verbanden, alleen soorten die het schema nu kent (de rest telt als overgeslagen)
  insert into app.demo_load_rows (tenant_id, phase, seq, kind, data)
  select t, 5, row_number() over (order by o), 'link', jsonb_build_object(
      'id', app.demo_uuid(t, 'link:' || (x ->> 'from') || '>' || (x ->> 'to') || ':' || (x ->> 'kind')),
      'kind', x ->> 'kind',
      'attributes', case when jsonb_typeof(x -> 'attributes') = 'object' then
        case when x #> '{attributes,data_objects}' is not null then jsonb_set(x -> 'attributes', '{data_objects}',
          (select coalesce(jsonb_agg(app.demo_uuid(t, 'item:' || k)), '[]') from jsonb_array_elements_text(x #> '{attributes,data_objects}') k))
        else x -> 'attributes' end else '{}' end,
      'from_module', case when (x ->> 'from') = any (v_nodes) then 'gov_library' else 'ref_data' end,
      'from_id', app.demo_uuid(t, case when (x ->> 'from') = any (v_nodes) then 'node:' else 'item:' end || (x ->> 'from')),
      'to_module', case when (x ->> 'to') = any (v_nodes) then 'gov_library' else 'ref_data' end,
      'to_id', app.demo_uuid(t, case when (x ->> 'to') = any (v_nodes) then 'node:' else 'item:' end || (x ->> 'to')))
  from jsonb_array_elements(coalesce(p -> 'links', '[]')) with ordinality a(x, o)
  where (x ->> 'kind') = any (v_kinds)
    and ((x ->> 'from') = any (v_nodes) or (x ->> 'from') = any (v_items))
    and ((x ->> 'to') = any (v_nodes) or (x ->> 'to') = any (v_items));

  select coalesce(jsonb_object_agg(k, c), '{}') into v_skipped from (
    select x ->> 'kind' k, count(*) c from jsonb_array_elements(coalesce(p -> 'links', '[]')) x
    where not (x ->> 'kind') = any (v_kinds) group by 1) s;
  -- Volgordevoorstellen bestaan (nog) niet in het product: de eigenaar wijzigt volgorde direct.
  v_skipped := v_skipped || coalesce((select jsonb_build_object('order_proposals', count(*))
    from jsonb_array_elements(coalesce(p #> '{activity,proposals}', '[]')) x where x ->> 'kind' = 'order' having count(*) > 0), '{}');

  -- Fase 6: activiteit (voorstellen, leveringslog, Wat AI krijgt-regels)
  insert into app.demo_load_rows (tenant_id, phase, seq, kind, data)
  select t, 6, row_number() over (order by g, o), k, d from (
    select 1 g, o, 'proposal' k, jsonb_build_object('id', app.demo_uuid(t, 'prop:' || (x ->> 'key')),
           'node_id', app.demo_uuid(t, 'node:' || (x ->> 'target')),
           'created_by', case when x ->> 'proposer' = any (v_users) then app.demo_uuid(t, 'user:' || (x ->> 'proposer')) end,
           'note', case when x ->> 'origin' = 'ai' or x ->> 'proposer' = 'ai'
                        then 'Govern-AI (demo): ' || coalesce(x ->> 'title', '') || '. ' || coalesce(x ->> 'summary', '')
                        else coalesce(x ->> 'title', '') || '. ' || coalesce(x ->> 'summary', '') end,
           'text', x #>> '{change,text}', 'created_at', app.demo_rel(now(), x ->> 'created')) d
    from jsonb_array_elements(coalesce(p #> '{activity,proposals}', '[]')) with ordinality a(x, o)
    where coalesce(x ->> 'kind', 'edit') = 'edit' and x #>> '{change,text}' is not null and (x ->> 'target') = any (v_nodes)
    union all
    select 2, o, 'delivery', jsonb_build_object(
           'user_id', app.demo_uuid(t, 'user:' || (x ->> 'user')), 'client_name', x ->> 'client', 'query', x ->> 'question',
           'at', app.demo_rel(now(), x ->> 'at'),
           'items', (select coalesce(jsonb_agg(jsonb_build_object('module', case when k = any (v_nodes) then 'gov_library' else 'ref_data' end,
                      'id', app.demo_uuid(t, case when k = any (v_nodes) then 'node:' else 'item:' end || k))), '[]')
                     from jsonb_array_elements_text(coalesce(x -> 'items', '[]')) k where k = any (v_nodes) or k = any (v_items))) d
    from jsonb_array_elements(coalesce(p #> '{activity,deliveries}', '[]')) with ordinality a(x, o)
    where (x ->> 'user') = any (v_users)
    union all
    select 3, o, 'ai_rule', jsonb_build_object('id', app.demo_uuid(t, 'airule:' || (x ->> 'item') || ':' || coalesce(x ->> 'client', '')),
           'item_id', app.demo_uuid(t, case when (x ->> 'item') = any (v_nodes) then 'node:' else 'item:' end || (x ->> 'item')),
           'effect', coalesce(x ->> 'effect', 'block'), 'note', x ->> 'note') d
    from jsonb_array_elements(coalesce(p #> '{activity,ai_rules}', '[]')) with ordinality a(x, o)
    where x ->> 'client' is null and ((x ->> 'item') = any (v_nodes) or (x ->> 'item') = any (v_items))) s;

  -- Fase 7: afronden (één rij)
  insert into app.demo_load_rows (tenant_id, phase, seq, kind, data) values (t, 7, 1, 'finish', '{}');

  -- Haakjes voor de demo-tour: sleutels naar ids (knoop, persoon of onderwerp)
  select coalesce(jsonb_object_agg(k, case when k = any (v_nodes) then app.demo_uuid(t, 'node:' || k)
                                           when k = any (v_users) then app.demo_uuid(t, 'user:' || k)
                                           when k = any (v_items) then app.demo_uuid(t, 'item:' || k) end), '{}')
    into v_hooks
  from (select jsonb_array_elements_text(coalesce(p #> '{demo_hooks,refs}', '[]')) k
        union select p #>> '{demo_hooks,gap}' union select p #>> '{demo_hooks,persona_view}') s where k is not null;

  update app.demo_loads l set
    totals = (select jsonb_object_agg(phase::text, c) from (select phase, count(*) c from app.demo_load_rows
               where tenant_id = t group by phase) s),
    skipped = v_skipped,
    hooks = jsonb_build_object('raw', coalesce(p -> 'demo_hooks', '{}'), 'ids', v_hooks)
  where l.tenant_id = t;

  return app.platform_demo_status(p_actor, t);
end $$;

-- ---------------------------------------------------------------------------
-- Eén rij laden (in demo-modus, dus zonder herberekening en audit). Alle inserts idempotent.
-- ---------------------------------------------------------------------------
create function app.demo_load_row(t uuid, p_kind text, d jsonb, p_anchor timestamptz) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_level uuid; v_pub timestamptz; v_rev timestamptz; v_due timestamptz; v_id uuid := (d ->> 'id')::uuid;
begin
  case p_kind
  when 'department' then
    insert into app.departments (id, tenant_id, parent_id, name) values (v_id, t, (d ->> 'parent_id')::uuid, d ->> 'name')
    on conflict do nothing;

  when 'user' then
    insert into app.users (id, tenant_id, idp_type, external_id, email, display_name)
    values (v_id, t, 'demo', d ->> 'email', d ->> 'email', d ->> 'name') on conflict do nothing;
    insert into app.user_roles (id, tenant_id, user_id, role_id, department_id, org_level_id)
    select app.demo_uuid(t, 'role:' || v_id), t, v_id, r.id, (d ->> 'department_id')::uuid, l.id
    from app.roles r, app.org_levels l
    where r.tenant_id = t and r.name = d ->> 'role' and r.is_system and l.tenant_id = t and l.rank = (d ->> 'rank')::int
    on conflict do nothing;

  when 'agent' then
    insert into app.agents (id, tenant_id, name, description) values (v_id, t, d ->> 'name', d ->> 'description')
    on conflict do nothing;

  when 'node' then
    select id into v_level from gov_library.level_types where tenant_id = t and position = (d ->> 'pos')::int;
    v_due := (d ->> 'review_due')::timestamptz;
    v_pub := coalesce((d ->> 'published_at')::timestamptz, p_anchor - interval '180 days');
    if v_due is not null and v_due <= v_pub then v_pub := v_due - interval '30 days'; end if;
    insert into gov_library.nodes (id, tenant_id, parent_id, level_type_id, title, sort_key, owner_user_id, department_id,
                                   performer_user_id, performer_agent_id, flow_kind, flow_lane, review_interval, created_at)
    values (v_id, t, (d ->> 'parent_id')::uuid, v_level, d ->> 'title', d ->> 'sort_key', (d ->> 'owner_id')::uuid, (d ->> 'department_id')::uuid,
            (d ->> 'perf_user')::uuid, (d ->> 'perf_agent')::uuid,
            case when (d ->> 'pos')::int in (4, 5) then d ->> 'flow_kind' else 'task' end,
            case when (d ->> 'pos')::int in (4, 5) then d ->> 'lane' else 'main' end,
            v_due - v_pub, least(v_pub, p_anchor - interval '1 day'))
    on conflict do nothing;
    if d ->> 'text' <> '' then
      insert into gov_library.node_versions (id, tenant_id, node_id, version, status, content, created_by, created_at,
                                             reviewed_at, reviewed_by)
      values (app.demo_uuid(t, 'ver:' || v_id || ':1'), t, v_id, 1, 'published',
              jsonb_build_object('format', 'markdown', 'text', d ->> 'text'),
              (d ->> 'owner_id')::uuid, v_pub, v_pub, (d ->> 'owner_id')::uuid)
      on conflict do nothing;
    end if;
    if (d ->> 'tenant_wide')::boolean then
      insert into gov_library.grants (id, tenant_id, node_id, subject_type, subject_id, permission)
      select app.demo_uuid(t, 'grant:' || v_id), t, v_id, 'department', dp.id, 'read'
      from app.departments dp where dp.tenant_id = t and dp.parent_id is null
      on conflict do nothing;
    end if;

  when 'branch' then
    insert into gov_library.flow_branches (id, tenant_id, decision_id, label, kind, target_id, end_label)
    values (v_id, t, (d ->> 'decision_id')::uuid, d ->> 'label', d ->> 'kind', (d ->> 'target_id')::uuid, d ->> 'end_label')
    on conflict do nothing;

  when 'parallel' then
    update gov_library.nodes set flow_parallel = true where tenant_id = t and id = v_id and not flow_parallel;

  when 'dependency' then
    insert into gov_library.flow_dependencies (id, tenant_id, node_id, after_id)
    values (v_id, t, (d ->> 'node_id')::uuid, (d ->> 'after_id')::uuid) on conflict do nothing;

  when 'cabinet' then
    insert into ref_data.cabinets (id, tenant_id, name, category, owner_user_id)
    values (v_id, t, d ->> 'name', d ->> 'category', (d ->> 'owner_id')::uuid) on conflict do nothing;
    if (d ->> 'confidential')::boolean then   -- vertrouwelijk = geblokkeerd voor alle AI-koppelingen (Wat AI krijgt)
      insert into app.ai_exposure_rules (id, tenant_id, item_id, effect, note)
      values (app.demo_uuid(t, 'expose:' || v_id), t, v_id, 'block', 'Vertrouwelijk (demoset)') on conflict do nothing;
    end if;

  when 'item' then
    insert into ref_data.items (id, tenant_id, cabinet_id, title, owner_user_id, kind, is_nordstyr, created_at)
    values (v_id, t, (d ->> 'cabinet_id')::uuid, d ->> 'title', (d ->> 'owner_id')::uuid, d ->> 'kind',
            (d ->> 'is_nordstyr')::boolean, p_anchor - interval '200 days')
    on conflict do nothing;
    if d -> 'content' is not null and jsonb_typeof(d -> 'content') = 'object' then
      insert into ref_data.item_versions (id, tenant_id, item_id, version, status, content, created_by, created_at,
                                          reviewed_at, reviewed_by)
      select app.demo_uuid(t, 'ver:' || v_id || ':1'), t, v_id, 1, 'published', d -> 'content',
             coalesce((d ->> 'owner_id')::uuid, c.owner_user_id), p_anchor - interval '200 days', p_anchor - interval '200 days',
             coalesce((d ->> 'owner_id')::uuid, c.owner_user_id)
      from ref_data.cabinets c where c.tenant_id = t and c.id = (d ->> 'cabinet_id')::uuid
      on conflict do nothing;
    end if;

  when 'link' then
    insert into app.links (id, tenant_id, from_module, from_id, to_module, to_id, kind, attributes, origin, status, proposed_at, decided_at)
    values (v_id, t, d ->> 'from_module', (d ->> 'from_id')::uuid, d ->> 'to_module', (d ->> 'to_id')::uuid, d ->> 'kind',
            coalesce(d -> 'attributes', '{}'), 'import', 'active', p_anchor - interval '60 days', p_anchor - interval '60 days')
    on conflict do nothing;

  when 'proposal' then   -- openstaand voorstel: nieuwe versie bovenop wat er staat
    insert into gov_library.node_versions (id, tenant_id, node_id, version, status, content, created_by, created_at, note)
    select v_id, t, (d ->> 'node_id')::uuid,
           coalesce((select max(v.version) from gov_library.node_versions v where v.tenant_id = t and v.node_id = (d ->> 'node_id')::uuid), 0) + 1,
           'proposed', jsonb_build_object('format', 'markdown', 'text', d ->> 'text'), (d ->> 'created_by')::uuid,
           coalesce((d ->> 'created_at')::timestamptz, p_anchor), left(d ->> 'note', 2000)
    where not exists (select 1 from gov_library.node_versions where id = v_id)
    on conflict do nothing;

  when 'delivery' then   -- leveringslog zoals MCP hem schrijft: items met gepubliceerde versie (null = geen/richtlijn)
    if not exists (select 1 from app.deliveries where tenant_id = t and user_id = (d ->> 'user_id')::uuid
                     and at = (d ->> 'at')::timestamptz and query = d ->> 'query') then
      insert into app.deliveries (tenant_id, user_id, channel, client_name, tool, query, items, at, withheld)
      select t, (d ->> 'user_id')::uuid, 'mcp', d ->> 'client_name', 'get_context', d ->> 'query',
             coalesce(jsonb_agg(jsonb_build_object('id', i ->> 'id', 'version',
               (select v.version from gov_library.node_versions v where v.tenant_id = t and v.node_id = (i ->> 'id')::uuid
                  and v.status = 'published'))), '[]'),
             (d ->> 'at')::timestamptz, 0
      from jsonb_array_elements(d -> 'items') i;
    end if;

  when 'ai_rule' then
    insert into app.ai_exposure_rules (id, tenant_id, item_id, effect, note)
    values (v_id, t, (d ->> 'item_id')::uuid, d ->> 'effect', left(d ->> 'note', 500)) on conflict do nothing;

  else
    raise exception 'onbekende staging-soort %', p_kind using errcode = '22023';
  end case;
end $$;
revoke all on function app.demo_load_row(uuid, text, jsonb, timestamptz) from public;

-- ---------------------------------------------------------------------------
-- 2. Stap: volgende batch van de huidige fase
-- ---------------------------------------------------------------------------
create function app.platform_demo_status(p_actor uuid, p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare l app.demo_loads;
begin
  perform app.platform_demo_require_admin(p_actor);
  if not exists (select 1 from app.tenants where id = p_tenant and is_demo) then return null; end if;   -- = 404
  select * into l from app.demo_loads where tenant_id = p_tenant;
  if not found then return jsonb_build_object('status', 'empty'); end if;
  return jsonb_build_object(
    'pack', l.pack, 'version', l.version, 'status', l.status, 'error', l.error,
    'phase', l.phase, 'phase_name', app.demo_phase_name(l.phase),
    'done', l.cursor, 'total', coalesce((l.totals ->> l.phase::text)::int, 0),
    'phases', (select jsonb_agg(jsonb_build_object('phase', g, 'name', app.demo_phase_name(g),
                 'total', coalesce((l.totals ->> g::text)::int, 0),
                 'done', case when l.status = 'ready' or g < l.phase then coalesce((l.totals ->> g::text)::int, 0)
                              when g = l.phase then l.cursor else 0 end) order by g)
               from generate_series(1, 7) g),
    'skipped', l.skipped, 'hooks', l.hooks -> 'ids',
    'started_at', l.started_at, 'finished_at', l.finished_at);
end $$;

create function app.platform_demo_step(p_actor uuid, p_tenant uuid, p_rows int default 500) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  l app.demo_loads; r record; v_n int := 0; v_last int; v_max int := least(greatest(coalesce(p_rows, 500), 1), 5000);
  v_err text; v_users int; v_nodes bigint;
begin
  perform app.platform_demo_require_admin(p_actor);
  select * into l from app.demo_loads where tenant_id = p_tenant
    and exists (select 1 from app.tenants where id = p_tenant and is_demo) for update;   -- één stap tegelijk per tenant
  if not found then return null; end if;
  if l.status = 'ready' then return app.platform_demo_status(p_actor, p_tenant); end if;

  perform set_config('app.demo_load', p_tenant::text, true);
  begin
    if l.phase = 7 then
      -- Afronden: één toegangsherberekening voor de hele set, dan staging weg.
      perform set_config('app.demo_load', '', true);
      -- Verse statistieken, anders kiest de planner voor de herberekening soms een plan van lege tabellen (minuten i.p.v. seconden).
      analyze app.users, app.user_roles, app.departments, app.role_permissions, gov_library.nodes, gov_library.grants;
      perform app.notify_access_change(p_tenant);
      select count(*) into v_users from app.users where tenant_id = p_tenant;
      select count(*) into v_nodes from gov_library.nodes where tenant_id = p_tenant;
      update app.demo_loads set status = 'ready', cursor = 1, error = null, finished_at = now() where tenant_id = p_tenant;
      delete from app.demo_load_rows where tenant_id = p_tenant;
      insert into app.platform_demo_events (tenant_id, tenant_name, action, actor_auth_id, set_code, rows_deleted)
      select p_tenant, t.name, 'load', p_actor, l.pack || ' v' || l.version, null from app.tenants t where t.id = p_tenant;
    else
      -- Statistieken bijwerken: anders houden de triggers (ladder, kringcheck) het plan van een lege tabel aan en wordt
      -- elke rij een volledige scan (kwadratisch bij 20k knopen). Kost enkele tientallen ms.
      if l.phase between 2 and 3 then
        analyze gov_library.nodes;
      end if;
      v_last := l.cursor;
      for r in select seq, kind, data from app.demo_load_rows
               where tenant_id = p_tenant and phase = l.phase and seq > l.cursor order by seq limit v_max loop
        perform app.demo_load_row(p_tenant, r.kind, r.data, l.anchor);
        v_last := r.seq; v_n := v_n + 1;
      end loop;
      if v_last >= coalesce((l.totals ->> l.phase::text)::int, 0) then
        -- Fase klaar: door naar de eerstvolgende fase met rijen (fase 7 heeft er altijd één).
        update app.demo_loads set status = 'loading', error = null, cursor = 0,
          phase = (select min(phase) from app.demo_load_rows where tenant_id = p_tenant and phase > l.phase)
        where tenant_id = p_tenant;
      else
        update app.demo_loads set status = 'loading', error = null, cursor = v_last where tenant_id = p_tenant;
      end if;
    end if;
  exception when others then
    -- Batch teruggedraaid; status failed met melding. Een volgende stap probeert dezelfde batch opnieuw.
    get stacked diagnostics v_err = message_text;
    update app.demo_loads set status = 'failed', error = left(v_err, 500) where tenant_id = p_tenant;
  end;
  perform set_config('app.demo_load', '', true);
  return app.platform_demo_status(p_actor, p_tenant);
end $$;

-- Reset (uit 20261212120000): wist nu eerst tabel voor tabel, zodat een geladen set (eigenaars, verbanden) niet
-- vastloopt op FK's zonder cascade. Toegangsherberekening wordt daarbij overgeslagen (app.demo_purging).
create or replace function app.platform_demo_reset(p_actor uuid, p_tenant uuid, p_confirm_name text, p_set_code text default null)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant  jsonb; v_modules jsonb; v_idps jsonb; v_admin jsonb;
  v_name    text;  v_deleted bigint := 0; v_n bigint; r record; v_left int; v_pass int := 0; v_done bigint;
begin
  perform app.platform_demo_require_admin(p_actor);

  -- Harde guard: alleen een bestaande demotenant met de juiste naam. Rij vergrendeld tot het einde.
  select to_jsonb(t), t.name into v_tenant, v_name from app.tenants t
   where t.id = p_tenant and t.is_demo and t.name = p_confirm_name
   for update;
  if v_tenant is null then
    raise exception 'only a demo tenant can be reset, and the name must match' using errcode = '42501';
  end if;

  -- Wat blijft: tenantrij (zonder instellingen), modules, IdP's en de oudste Tenantbeheerder.
  select coalesce(jsonb_agg(to_jsonb(m)), '[]') into v_modules from app.tenant_modules m where m.tenant_id = p_tenant;
  select coalesce(jsonb_agg(to_jsonb(i)), '[]') into v_idps from app.tenant_identity_providers i where i.tenant_id = p_tenant;
  select to_jsonb(u) into v_admin from app.users u
   where u.tenant_id = p_tenant and exists (
     select 1 from app.user_roles ur join app.roles ro on ro.id = ur.role_id
      where ur.user_id = u.id and ro.name = 'Tenantbeheerder' and ro.is_system)
   order by u.created_at, u.id limit 1;
  if v_admin is null then
    raise exception 'demo tenant has no Tenantbeheerder to keep' using errcode = '22023';
  end if;

  -- Tel wat er nu staat (voor de log), in elke tabel met tenant_id in app en de moduleschema's.
  for r in
    select c.table_schema, c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.column_name = 'tenant_id' and tb.table_type = 'BASE TABLE'
      and (c.table_schema = 'app' or c.table_schema in (select schema_name from app.modules where schema_name is not null))
      and not (c.table_schema = 'app' and c.table_name = 'platform_demo_events')
  loop
    execute format('select count(*) from %I.%I where tenant_id = $1', r.table_schema, r.table_name) into v_n using p_tenant;
    v_deleted := v_deleted + v_n;
  end loop;

  -- Wissen: cascade vanaf de tenant, in wismodus (geen audit, systeemrollen en audit-log mogen weg).
  perform set_config('app.purge_tenant', p_tenant::text, true);
  -- Eerst tabel voor tabel leeg zolang dat opschiet: een cascade vanaf de tenant alleen breekt op FK's zonder cascade
  -- (bijv. eigenaar van een onderwerp of knoop -> gebruiker) zodra er echte inhoud in staat. Wat vastzit of zich
  -- alleen via de tenant laat wissen (ladder, systeemrollen), gaat daarna mee in de cascade.
  loop
    v_pass := v_pass + 1; v_left := 0; v_done := 0;
    for r in
      select c.table_schema, c.table_name from information_schema.columns c
      join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
      where c.column_name = 'tenant_id' and tb.table_type = 'BASE TABLE'
        and (c.table_schema = 'app' or c.table_schema in (select schema_name from app.modules where schema_name is not null))
        and not (c.table_schema = 'app' and c.table_name in ('platform_demo_events', 'tenants'))
      order by (c.table_schema = 'app'), c.table_schema, c.table_name
    loop
      begin
        execute format('delete from %I.%I where tenant_id = $1', r.table_schema, r.table_name) using p_tenant;
        get diagnostics v_n = row_count;
        v_done := v_done + v_n;
      exception when others then
        v_left := v_left + 1;
      end;
    end loop;
    exit when v_left = 0 or v_done = 0 or v_pass >= 10;
  end loop;
  delete from app.tenants where id = p_tenant;

  -- Vangnet: tabellen zonder FK naar tenants. Na deze lus mag er nergens meer een rij van deze tenant staan.
  for r in
    select c.table_schema, c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.column_name = 'tenant_id' and tb.table_type = 'BASE TABLE'
      and (c.table_schema = 'app' or c.table_schema in (select schema_name from app.modules where schema_name is not null))
      and not (c.table_schema = 'app' and c.table_name = 'platform_demo_events')
  loop
    execute format('delete from %I.%I where tenant_id = $1', r.table_schema, r.table_name) using p_tenant;
    execute format('select count(*) from %I.%I where tenant_id = $1', r.table_schema, r.table_name) into v_n using p_tenant;
    if v_n > 0 then
      raise exception 'reset left rows in %.%', r.table_schema, r.table_name using errcode = 'P0001';
    end if;
  end loop;

  -- Opbouwen met hetzelfde id (links en bladwijzers blijven werken).
  perform set_config('app.demo_create', p_tenant::text, true);
  insert into app.tenants select * from jsonb_populate_record(null::app.tenants, v_tenant || '{"settings": {}}'::jsonb);
  perform set_config('app.demo_create', '', true);
  insert into app.tenant_modules select * from jsonb_populate_recordset(null::app.tenant_modules, v_modules);
  insert into app.tenant_identity_providers select * from jsonb_populate_recordset(null::app.tenant_identity_providers, v_idps);
  perform app.seed_tenant_baseline(p_tenant, v_name);
  insert into app.users select * from jsonb_populate_record(null::app.users, v_admin);
  perform app.grant_tenant_admin(p_tenant, (v_admin ->> 'id')::uuid);
  perform set_config('app.purge_tenant', '', true);

  insert into app.platform_demo_events (tenant_id, tenant_name, action, actor_auth_id, set_code, rows_deleted)
  values (p_tenant, v_name, 'reset', p_actor, p_set_code, v_deleted);
  return v_deleted;
end $$;

-- Terug naar beginstand: reset (zelfde guards: demotenant + exacte naam) en hetzelfde pakket opnieuw klaarzetten.
-- Eén transactie: mislukt het klaarzetten, dan blijft de oude stand staan. Daarna laadt de API met stappen.
create function app.platform_demo_restore(p_actor uuid, p_tenant uuid, p_confirm_name text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_pack jsonb; v_code text;
begin
  perform app.platform_demo_require_admin(p_actor);
  select l.source, l.pack into v_pack, v_code from app.demo_loads l
   where l.tenant_id = p_tenant and exists (select 1 from app.tenants where id = p_tenant and is_demo);
  if v_pack is null then
    raise exception 'Er is nog geen set geladen in deze demotenant.' using errcode = '55000', hint = 'user';
  end if;
  perform app.platform_demo_reset(p_actor, p_tenant, p_confirm_name, v_code);
  return app.platform_demo_stage(p_actor, p_tenant, v_pack);
end $$;

-- Demotenants met laadstatus (voor het platformscherm). Echte tenants staan hier nooit in.
create function app.platform_demo_list(p_actor uuid) returns table (
  id uuid, name text, status text, created_at timestamptz, pack text, version int, load_status text,
  phase int, finished_at timestamptz, nodes bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app.platform_demo_require_admin(p_actor);
  return query
    select t.id, t.name, t.status, t.created_at, l.pack, l.version, l.status, l.phase, l.finished_at,
           (select count(*) from gov_library.nodes n where n.tenant_id = t.id)
    from app.tenants t left join app.demo_loads l on l.tenant_id = t.id
    where t.is_demo order by t.created_at;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'app.platform_demo_stage(uuid, uuid, jsonb)',
    'app.platform_demo_step(uuid, uuid, int)',
    'app.platform_demo_status(uuid, uuid)',
    'app.platform_demo_list(uuid)',
    'app.platform_demo_restore(uuid, uuid, text)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to nordstyr_platform', f);
  end loop;
end $$;
