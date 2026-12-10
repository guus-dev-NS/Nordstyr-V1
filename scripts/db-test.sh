#!/usr/bin/env bash
# Past alle migraties toe op een lege database en draait de pgTAP-tests.
# Gebruik: DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54400/postgres scripts/db-test.sh [testbestand...]
set -euo pipefail
: "${DATABASE_URL:?zet DATABASE_URL}"
cd "$(dirname "$0")/.."
export PGOPTIONS="-c client_min_messages=warning"

if [[ "${SKIP_MIGRATE:-0}" != "1" ]]; then
  psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -c "drop schema if exists ref_data cascade; drop schema if exists gov_library cascade; drop schema if exists app cascade" >/dev/null
  for f in supabase/migrations/*.sql; do
    psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -f "$f" >/dev/null
  done
  # Testfixture: zonder Auth-service bestaat auth.identities niet; maak een stub (alleen lokaal/CI).
  ADMIN_URL="${ADMIN_DATABASE_URL:-${DATABASE_URL/postgres:postgres@/supabase_admin:postgres@}}"
  psql "$ADMIN_URL" -q -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
create table if not exists auth.identities (
  user_id uuid, provider text, identity_data jsonb, last_sign_in_at timestamptz);
grant all on auth.identities to postgres;
SQL
fi

tests=("$@"); [[ ${#tests[@]} -eq 0 ]] && tests=(supabase/tests/*.test.sql)
fail=0
for f in "${tests[@]}"; do
  out=$(psql "$DATABASE_URL" -At -v ON_ERROR_STOP=1 -f "$f" 2>&1) || { echo "FAIL $f"; echo "$out" | tail -5; fail=1; continue; }
  plan=$(echo "$out" | grep -Eo '^1\.\.[0-9]+' | head -1 | cut -d. -f3)
  oks=$(echo "$out" | grep -c '^ok ' || true)
  if echo "$out" | grep -q '^not ok' || [[ "$oks" != "$plan" ]]; then
    echo "FAIL $f ($oks/$plan)"; echo "$out" | grep -E '^(not ok|#)'; fail=1
  else
    echo "ok   $f ($oks/$plan)"
  fi
done
exit $fail
