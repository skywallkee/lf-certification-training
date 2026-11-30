# 0027. Monitoring with Gatus and a small server-check agent

Date: 2026-11-30
Status: Accepted

## Context

The platform runs on the owner's home server (ADR 0024) and sometimes on their Windows PC, for themselves and a
few invited people. Nobody watches it all day, so a stopped service, a full disk, memory pressure from labs or a
backup that quietly stopped would go unnoticed until a learner hit it. The server has 16 GB of RAM that the labs
need, so whatever watches it has to be small, and it has to fit the existing compose setup: everything on
127.0.0.1 in the 4000s, reached over `tailscale serve`, configured from `.env`.

Options considered:

- **Prometheus, node-exporter, Alertmanager and Grafana**: the full picture, but four services and several hundred
  MB of memory for a handful of yes/no questions.
- **Uptime Kuma**: a friendly status page with many notification channels, but configured by clicking in its UI
  (state in its own database, not in the repository), and Node-based at about 100 MB.
- **Writing our own checker in the web app**: no new service, but the app cannot report itself being down.
- **Gatus**: one Go binary (under 10 MB of memory here) configured in YAML, with HTTP and TCP checks, a status page, a
  week of history in SQLite, email and ntfy alerts among many others, and "external endpoints" that accept pushed
  results, with a heartbeat that alerts when the pushes stop.

## Decision

- **Gatus checks the services** (`monitor`, image pinned): the web app's new `/api/health` (which also queries the
  database), Postgres over TCP, the lab controller's and narrator's `/health`, and Mailpit, every minute.
- **A BusyBox agent checks the server** (`monitor-agent`, `platform/monitor/agent.sh`): free disk on Docker's disk
  and the backup folders, `MemAvailable`, the 15-minute load per core, and the age of the newest automatic backup
  (and its second copy). It pushes each result to Gatus every minute. Gatus alerts if the pushes stop for 5 minutes.
- **The agent writes the Gatus configuration from `.env`** when it starts: email alerts reuse the app's `SMTP_URL`
  and go to `ADMIN_EMAILS` by default, so turning monitoring on needs no new settings; ntfy is one more line. Alert
  lines are kept only for channels that are set up. Unchanged files are not rewritten, so Gatus does not reload.
- **Alert rules**: 3 failures in a row (about 3 minutes) trigger an alert, a reminder follows every 6 hours, and 2
  passes send an all-clear.
- **Opt-in by compose profile.** Both services have `profiles: [monitoring]`; `selfhost-init.sh` writes
  `COMPOSE_PROFILES=monitoring`, so a laptop stays as it was. The status page listens on 127.0.0.1:4090 and
  `tailscale-serve.sh` publishes it on 8446, which the suggested learner access rule leaves out.
- **An optional outside heartbeat** (`MONITOR_HEARTBEAT_URL`, e.g. healthchecks.io) covers the one failure nothing
  on the server can report: the server itself being down.

## Consequences

- About 20 MB of memory (measured: under 10 MB at start) and two more containers; no new image to build.
- Alerts work with the email setup the app already needs. Whole-server outages are only caught with the outside
  heartbeat, which needs an account there.
- The checks live in `platform/monitor/services.yaml`; adding a service means adding a check there.
- Memory and load inside Docker Desktop measure its WSL VM, not the whole Windows PC.
