# Schema `app` (samenvatting)

Alle tabellen: RLS enable+force, audit-trigger, `tenant_id` (behalve `tenants`, `permissions`).

| Tabel | Kern | Schrijven vereist |
|---|---|---|
| tenants | name, idp_type, idp_ref (bewijs via IdP), status, settings | platform (`app.create_tenant`) |
| users | auth_user_id, idp_type, external_id, email, status | users.manage |
| groups, group_members | IdP- of handmatige groepen | users.manage |
| permissions | vaste catalogus (code, category) | alleen migraties |
| departments | boom via parent_id, geen cycli | access.manage |
| org_levels | name, rank (1 = hoogst) | access.manage |
| roles | name, is_system (startsjabloon, niet te verwijderen) | access.manage |
| role_permissions | role × permission × scope (own_department, department_tree, organization) | access.manage |
| user_roles | user × role × department (null = org) × org_level | access.manage |
| level_types | indeling bibliotheek (Kast, Boek, ...), position | access.manage |
| nodes | boom; owner, department, org_level, inherit, visible_upward, review_interval | own op parent (root: node.own in afdeling) |
| node_versions | version, status (draft/proposed/published/superseded), content | contribute (concept), own (publiceren) |
| grants | node × subject (user/group/role/department[+min_level_rank]) × read/contribute/own | own op knoop of access.manage |
| effective_access | user × node × permission, vooraf berekend; RLS op content leest alleen dit | alleen `app.recompute_access` |
| audit_log | actor, action, object, before/after; append-only | alleen triggers |

## Functies
- `app.set_context(tenant, user)` context voor de transactie; weigert onbekende/inactieve gebruiker.
- `app.current_tenant()`, `app.current_user_id()`.
- `app.has_permission(code, department default null)`: null = organisatiebreed (scope organization).
- `app.department_subtree(dept)` afdeling + sub-afdelingen.
- `app.create_tenant(name, admin_email, ...)` maakt niveaus (C-level, Management, Lower management, Werknemer), hoofdafdeling, 4 startrollen en de eerste Tenantbeheerder.

- `app.can(node, permission)` leest effective_access voor de huidige gebruiker.
- `app.recompute_access(tenant)` draait via statement-triggers bij elke wijziging in knopen, grants, rollen, afdelingen, niveaus, groepen, gebruikers.

- `app.resolve_login(auth_user)` + `app.custom_access_token_hook(event)`: tenant via IdP-claim, koppelt bestaande gebruiker (external_id of e-mail binnen die tenant) of maakt hem JIT aan zonder rol; inactief = 403.

## Zichtregels bibliotheek
Recht = (rolrecht node.* met scope die de afdeling van de knoop dekt ∩ niveau gelijk of hoger) ∪ (grant op knoop/voorouder ∩ rolrecht ergens) ∪ eigenaar van knoop/voorouder. `inherit=false` stopt grants en eigenaarschap van boven; `visible_upward=false` laat alleen het eigen niveau toe. Scope department_tree geeft ook leesrecht op content van bovenliggende afdelingen (besluit 3 dec). Afdeling en niveau erven van boven als ze leeg zijn. Lezers zien alleen published versies.

## Besluiten
- Zicht loopt via eigen afdeling + sub-afdelingen, ook voor C-level (Guus, 3 dec 2026).
- Beheer van rollen en toewijzingen is voorlopig alleen organisatiebreed; gedelegeerd beheer per afdeling volgt (risico op escalatie).
