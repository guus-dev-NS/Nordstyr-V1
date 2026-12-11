-- Taalmodel per functie: 'import' (documentimport, = settings.extraction) en 'govern' (AI-voorstellen, settings.ai_models.govern).
-- Alleen vorm en recht; welke aanbieders bestaan bepaalt de API. Sleutels nooit in de database.
create or replace function app.set_ai_function_model(p_function text, p_provider text, p_model text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  if app.current_tenant() is null or not app.has_permission('tenant.settings') then
    raise exception 'geen recht' using errcode = '42501';
  end if;
  if p_function = 'import' then
    return app.set_extraction_model(p_provider, p_model);
  end if;
  if p_function <> 'govern' then
    raise exception 'onbekende functie' using errcode = '22023';
  end if;
  if p_provider is not null and (p_provider !~ '^[a-z_]{1,40}$' or length(coalesce(p_model, '')) > 100) then
    raise exception 'ongeldige keuze' using errcode = '22023';
  end if;
  update app.tenants set settings = case
      when p_provider is null then settings #- '{ai_models,govern}'
      else jsonb_set(jsonb_set(settings, '{ai_models}', coalesce(settings->'ai_models', '{}'::jsonb)),
        '{ai_models,govern}', jsonb_build_object('provider', p_provider, 'model', coalesce(trim(p_model), ''))) end
    where id = app.current_tenant()
    returning settings #> '{ai_models,govern}' into r;
  return r;
end $$;
revoke all on function app.set_ai_function_model(text, text, text) from public;
grant execute on function app.set_ai_function_model(text, text, text) to nordstyr_user;
