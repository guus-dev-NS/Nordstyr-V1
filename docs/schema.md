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
| audit_log | actor, action, object, before/after; append-only | alleen triggers |

## Functies
- `app.set_context(tenant, user)` context voor de transactie; weigert onbekende/inactieve gebruiker.
- `app.current_tenant()`, `app.current_user_id()`.
- `app.has_permission(code, department default null)`: null = organisatiebreed (scope organization).
- `app.department_subtree(dept)` afdeling + sub-afdelingen.
- `app.create_tenant(name, admin_email, ...)` maakt niveaus (C-level, Management, Lower management, Werknemer), hoofdafdeling, 4 startrollen en de eerste Tenantbeheerder.

## Besluiten
- Zicht loopt via eigen afdeling + sub-afdelingen, ook voor C-level (Guus, 3 dec 2026).
- Beheer van rollen en toewijzingen is voorlopig alleen organisatiebreed; gedelegeerd beheer per afdeling volgt (risico op escalatie).
