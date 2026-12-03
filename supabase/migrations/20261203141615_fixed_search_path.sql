-- Supabase security advisor (0011): vaste search_path op alle functies.
alter function app.current_tenant() set search_path = '';
alter function app.current_user_id() set search_path = '';
alter function app.audit_log_immutable() set search_path = '';
alter function app.departments_no_cycle() set search_path = '';
alter function app.roles_protect_system() set search_path = '';
alter function app.nodes_no_cycle() set search_path = '';
