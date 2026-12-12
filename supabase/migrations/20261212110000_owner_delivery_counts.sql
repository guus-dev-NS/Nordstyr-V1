-- Startpagina "Gebruikt door AI": hoe vaak is kennis van deze eigenaar aan AI geleverd (van wie dan ook).
-- De leveringslog is voor gewone gebruikers alleen eigen rijen, dus dit is een security definer-functie die
-- uitsluitend tellers teruggeeft (deze 7 dagen en de 7 daarvoor), nooit wie of welke vraag, en alleen voor items
-- waarvan de aanroeper zelf eigenaar is (gov_library.nodes.owner_user_id) in de eigen tenant.
create function gov_library.my_delivery_counts()
returns table (now_n int, before_n int)
language sql stable security definer set search_path = '' as $$
  select count(*) filter (where d.at >= now() - interval '7 days')::int,
         count(*) filter (where d.at < now() - interval '7 days' and d.at >= now() - interval '14 days')::int
  from app.deliveries d
  cross join lateral jsonb_array_elements(d.items) i
  join gov_library.nodes n on n.id = (i.value->>'id')::uuid
  where app.current_tenant() is not null and app.current_user_id() is not null
    and d.tenant_id = app.current_tenant() and n.tenant_id = app.current_tenant()
    and n.owner_user_id = app.current_user_id()
    and d.at >= now() - interval '14 days'
$$;
revoke all on function gov_library.my_delivery_counts() from public;
grant execute on function gov_library.my_delivery_counts() to nordstyr_user;
