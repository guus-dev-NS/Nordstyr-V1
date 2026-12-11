-- Usertest #1: een kast/proces met een beslispunt verwijderen mislukte ("Takken horen bij een beslispunt.").
-- Oorzaak: bij een cascade is het beslispunt soms al weg terwijl zijn takken (cascade volgt later in het statement)
-- nog bestaan; als daarna een doel van zo'n tak wordt verwijderd, zet de opruimtrigger die tak op "doorgaan" en
-- weigert flow_branch_check de update omdat het beslispunt ontbreekt. Oplossing: takken van een verdwenen beslispunt
-- direct mee verwijderen in plaats van ze bij te werken. Overig gedrag blijft gelijk.
create or replace function gov_library.flow_node_cleanup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    delete from gov_library.flow_branches b where b.target_id = old.id
      and not exists (select 1 from gov_library.nodes d where d.id = b.decision_id and d.tenant_id = b.tenant_id);
    update gov_library.flow_branches set kind = 'next', target_id = null where target_id = old.id;
    return old;
  end if;
  if new.parent_id is distinct from old.parent_id then
    delete from gov_library.flow_branches where decision_id = new.id;
    update gov_library.flow_branches set kind = 'next', target_id = null where target_id = new.id;
  elsif new.flow_kind = 'task' and old.flow_kind = 'decision' then
    delete from gov_library.flow_branches where decision_id = new.id;
  end if;
  return new;
end $$;
