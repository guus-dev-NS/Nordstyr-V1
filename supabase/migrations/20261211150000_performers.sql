-- Eigenaar en uitvoerder per niveau (besluit Guus 11 dec 2026). Eigenaar blijft altijd een mens (owner_user_id: beslist,
-- keurt goed, geeft beheerrecht). Uitvoerder = wie het werk doet: een collega of een benoemde AI-agent. Uitvoerder geeft
-- geen rechten; een agent krijgt hiermee nooit toegang tot data. Leeg = erft van het niveau erboven (alleen weergave).

-- AI-agents: benoemde AI-uitvoerders van de tenant. Kern (schema app), dus elke methodiekmodule kan ernaar verwijzen.
create table app.agents (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references app.tenants (id) on delete cascade,
  name         text not null check (char_length(btrim(name)) between 1 and 100),
  description  text check (char_length(description) <= 1000),
  model        text check (char_length(model) <= 100),     -- vrije omschrijving, bijv. "Copilot Studio" of "Mistral"
  status       text not null default 'active' check (status in ('active', 'retired')),
  created_at   timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);
alter table app.agents enable row level security;
alter table app.agents force row level security;
create trigger audit after insert or update or delete on app.agents
  for each row execute function app.audit_row();

-- Iedereen in de tenant leest (namen tonen); beheren met tenant.settings (zelfde recht als het AI-model).
create policy agent_read on app.agents for select to nordstyr_user using (tenant_id = app.current_tenant());
create policy agent_insert on app.agents for insert to nordstyr_user
  with check (tenant_id = app.current_tenant() and app.has_permission('tenant.settings'));
create policy agent_update on app.agents for update to nordstyr_user
  using (tenant_id = app.current_tenant() and app.has_permission('tenant.settings'))
  with check (tenant_id = app.current_tenant() and app.has_permission('tenant.settings'));
create policy agent_delete on app.agents for delete to nordstyr_user
  using (tenant_id = app.current_tenant() and app.has_permission('tenant.settings'));
grant select, insert, update, delete on app.agents to nordstyr_user;

-- Uitvoerder op een knoop: hoogstens één van beide. Wijzigen = zelfde recht als de knoop wijzigen (update-policy, own).
alter table gov_library.nodes
  add column performer_user_id uuid,
  add column performer_agent_id uuid,
  add constraint nodes_one_performer check (performer_user_id is null or performer_agent_id is null),
  add constraint nodes_performer_user_fk foreign key (tenant_id, performer_user_id)
    references app.users (tenant_id, id) on delete set null (performer_user_id),
  add constraint nodes_performer_agent_fk foreign key (tenant_id, performer_agent_id)
    references app.agents (tenant_id, id) on delete set null (performer_agent_id);
create index on gov_library.nodes (performer_agent_id) where performer_agent_id is not null;
create index on gov_library.nodes (performer_user_id) where performer_user_id is not null;

-- Een buiten dienst gestelde agent of gedeactiveerde collega kan geen nieuwe uitvoerder worden.
create function gov_library.performer_check() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (tg_op = 'INSERT' or new.performer_agent_id is distinct from old.performer_agent_id) and new.performer_agent_id is not null
     and not exists (select 1 from app.agents where id = new.performer_agent_id and status = 'active') then
    raise exception 'agent is not active' using errcode = '23514', hint = 'user';
  end if;
  if (tg_op = 'INSERT' or new.performer_user_id is distinct from old.performer_user_id) and new.performer_user_id is not null
     and not exists (select 1 from app.users where id = new.performer_user_id and status = 'active') then
    raise exception 'user is not active' using errcode = '23514', hint = 'user';
  end if;
  return new;
end $$;
create trigger performer_check before update of performer_user_id, performer_agent_id on gov_library.nodes
  for each row execute function gov_library.performer_check();
create trigger performer_check_insert before insert on gov_library.nodes
  for each row when (new.performer_user_id is not null or new.performer_agent_id is not null)
  execute function gov_library.performer_check();

-- Eigenaar en uitvoerder zoals getoond: eigen waarde, anders de dichtstbijzijnde voorouder (via = naam van dat niveau).
-- Security invoker: de klim stopt bij een ouder die de gebruiker niet mag zien (RLS), dus geen lek via namen.
create function gov_library.node_people(p_node uuid) returns jsonb
language sql stable set search_path = '' as $$
  with recursive up as (
    select id, parent_id, level_type_id, owner_user_id, performer_user_id, performer_agent_id, 0 as d
      from gov_library.nodes where id = p_node
    union all
    select n.id, n.parent_id, n.level_type_id, n.owner_user_id, n.performer_user_id, n.performer_agent_id, up.d + 1
      from gov_library.nodes n join up on n.id = up.parent_id where up.d < 20),
  o as (select * from up where owner_user_id is not null order by d limit 1),
  p as (select * from up where performer_user_id is not null or performer_agent_id is not null order by d limit 1)
  select jsonb_build_object(
    'owner', (select jsonb_build_object('kind', 'user', 'id', u.id, 'name', coalesce(u.display_name, u.email),
                'via', case when o.d = 0 then null else l.name end)
              from o join app.users u on u.id = o.owner_user_id join gov_library.level_types l on l.id = o.level_type_id),
    'performer', (select jsonb_build_object('kind', case when p.performer_agent_id is null then 'user' else 'agent' end,
                'id', coalesce(p.performer_agent_id, p.performer_user_id), 'name', coalesce(a.name, u.display_name, u.email),
                'via', case when p.d = 0 then null else l.name end)
              from p left join app.users u on u.id = p.performer_user_id left join app.agents a on a.id = p.performer_agent_id
              join gov_library.level_types l on l.id = p.level_type_id));
$$;
revoke all on function gov_library.node_people(uuid), gov_library.performer_check() from public;
grant execute on function gov_library.node_people(uuid) to nordstyr_user;
