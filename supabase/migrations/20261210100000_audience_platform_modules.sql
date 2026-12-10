-- Zichtbaarheid per laag: eigenaar ziet wie een knoop nu kan lezen, bijdragen of beheren (uit effective_access).
-- Platformscherm: team NordStyr leest de modulecatalogus.

-- Wie ziet deze knoop? Alleen voor de eigenaar van de knoop of access.manage; anders nul rijen.
-- Security definer omdat effective_access voor gewone gebruikers alleen de eigen rijen toont.
create function gov_library.node_audience(p_node uuid)
returns table (user_id uuid, name text, permission text)
language sql stable security definer set search_path = ''
as $$
  select u.id, coalesce(u.display_name, u.email),
         (array['read', 'contribute', 'own'])[max(case ea.permission when 'own' then 3 when 'contribute' then 2 else 1 end)]
  from gov_library.effective_access ea
  join app.users u on u.tenant_id = ea.tenant_id and u.id = ea.user_id
  where ea.tenant_id = app.current_tenant() and ea.node_id = p_node and u.status = 'active'
    and (gov_library.can(p_node, 'own') or app.has_permission('access.manage'))
  group by u.id, u.display_name, u.email
  order by 2
$$;
revoke all on function gov_library.node_audience(uuid) from public;
grant execute on function gov_library.node_audience(uuid) to nordstyr_user;

-- Modulecatalogus voor het platformscherm (geen tenantdata).
create function app.platform_list_modules()
returns table (code text, kind text, name text, is_default boolean)
language sql stable security definer set search_path = ''
as $$ select code, kind, name, is_default from app.modules order by kind, code $$;
revoke all on function app.platform_list_modules() from public;
grant execute on function app.platform_list_modules() to nordstyr_platform;
