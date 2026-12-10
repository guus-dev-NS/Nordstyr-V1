-- Taalmodel voor documentimport: de klant (tenant.settings) kiest zelf aanbieder en model.
-- Opgeslagen in app.tenants.settings.extraction = { provider, model }; null = omgevingsstandaard.
-- Welke aanbieders bestaan, bepaalt de API (adapters); hier alleen vorm en recht. API-sleutels nooit in de database.
create or replace function app.set_extraction_model(p_provider text, p_model text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  if app.current_tenant() is null or not app.has_permission('tenant.settings') then
    raise exception 'geen recht' using errcode = '42501';
  end if;
  if p_provider is not null and (p_provider !~ '^[a-z_]{1,40}$' or length(coalesce(p_model, '')) > 100) then
    raise exception 'ongeldige keuze' using errcode = '22023';
  end if;
  update app.tenants set settings = case when p_provider is null then settings - 'extraction'
      else jsonb_set(settings, '{extraction}', jsonb_build_object('provider', p_provider, 'model', coalesce(trim(p_model), ''))) end
    where id = app.current_tenant()
    returning settings -> 'extraction' into r;
  return r;
end $$;
revoke all on function app.set_extraction_model(text, text) from public;
grant execute on function app.set_extraction_model(text, text) to nordstyr_user;
