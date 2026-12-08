#!/usr/bin/env sh
# Removes the sample logins, the sample analytics cohort and the sample discussions from the running stack's
# database right away (scripts/remove-sample-data.sql). Run it from anywhere in the repository on the server:
#
#   scripts/remove-sample-data.sh
#
# The setup job does the same on its next start, so this is only needed to clean up without rebuilding.
set -eu
cd "$(dirname "$0")/.."
docker compose exec -T postgres psql -U postgres -d lfct -v ON_ERROR_STOP=1 < scripts/remove-sample-data.sql
