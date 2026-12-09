#!/bin/sh
# Kubesec with the lab default: `kubesec scan` validates manifests against the Kubernetes JSON schemas baked into the
# image (/opt/kubesec-schemas), instead of fetching them from GitHub, so it works in a lab with no internet. A
# --schema-location given on the command line wins.
if [ "${1:-}" = scan ]; then
  case " $* " in
    *" --schema-location"*) ;;
    *) shift; exec /usr/local/lib/kubesec/kubesec scan --schema-location /opt/kubesec-schemas "$@" ;;
  esac
fi
exec /usr/local/lib/kubesec/kubesec "$@"
