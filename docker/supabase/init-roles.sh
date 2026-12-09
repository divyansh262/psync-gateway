#!/bin/bash
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username supabase_admin --dbname "${POSTGRES_DB:-postgres}" <<-EOSQL
  ALTER USER authenticator WITH PASSWORD '${POSTGRES_PASSWORD}';
  ALTER USER supabase_admin WITH PASSWORD '${POSTGRES_PASSWORD}';
  ALTER USER postgres WITH PASSWORD '${POSTGRES_PASSWORD}';
EOSQL
