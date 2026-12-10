#!/bin/sh
# Trivy with the lab defaults (ADR 0040): it reads the vulnerability database the lab controller shares read-only at
# /var/lib/trivy, never downloads one, and keeps its scan cache in memory, so that several scans and several
# sessions read the same files at once. A variable set by the caller wins, so `TRIVY_...=x trivy` still works, also
# under sudo, which drops the environment of the shell.
: "${TRIVY_CACHE_DIR:=/var/lib/trivy/current}"
: "${TRIVY_SKIP_DB_UPDATE:=true}"
: "${TRIVY_SKIP_JAVA_DB_UPDATE:=true}"
: "${TRIVY_SKIP_CHECK_UPDATE:=true}"
: "${TRIVY_CACHE_BACKEND:=memory}"
: "${TRIVY_DISABLE_VEX_NOTICE:=true}"
export TRIVY_CACHE_DIR TRIVY_SKIP_DB_UPDATE TRIVY_SKIP_JAVA_DB_UPDATE TRIVY_SKIP_CHECK_UPDATE TRIVY_CACHE_BACKEND TRIVY_DISABLE_VEX_NOTICE
exec /usr/local/lib/trivy/trivy "$@"
