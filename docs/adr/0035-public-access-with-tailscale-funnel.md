# 0035. Public access with Tailscale Funnel, and invite-only sign-ups

Date: 2026-12-03
Status: Accepted

## Context

The self-hosted platform (ADR 0024) is reachable only inside the owner's tailnet, so every learner has to install
Tailscale and be invited to the tailnet or have the machine shared with them. The owner wants people to use it
from any browser instead, still without router ports, a domain or a cloud host. Tailscale Funnel publishes a
`tailscale serve` port on the same `*.ts.net` name to the internet, but only ports 443, 8443 and 10000.

The tailnet layout uses five ports: the app (443), the terminal WebSocket (8443), one per docs site (8444, 8445)
and the status page (8446). Opening the app to the internet also opens its sign-up form to anyone, and lab
clusters are privileged containers (ADR 0024), so a stranger with an account could take over the server.

## Decision

- **The terminal moves under the app's port.** Tailscale serve routes by path: `/terminal` on 443 goes to the
  controller. Tailscale strips the mount point and the target URL (`http://127.0.0.1:4001/terminal`) adds it
  back, so the controller still sees `/terminal/<session>` and needs no change. `LAB_TERMINAL_URL` becomes
  `wss://<name>.ts.net`; the web app already builds `/terminal/<id>` on it, and the CSP's `connect-src` is that
  origin. Only `/terminal/*` of the controller is published; its internal API is not.
- **The docs sites take the other two Funnel ports** (8443 kubernetes.io, 10000 helm.sh), keeping one origin per
  site for the reason in ADR 0024 (their scripts must not run on the app's origin).
- **The status page stays private**: `tailscale serve` (tailnet only) on 8446. Mailpit, Postgres and the narrator
  are not published at all.
- **One script switches layouts.** `scripts/tailscale-funnel.sh` resets the serve config, sets the Funnel layout
  and rewrites the three affected `.env` lines (`LAB_TERMINAL_URL`, `LAB_DOCS_URL`, `SIGNUP_MODE`);
  `scripts/tailscale-funnel.sh off` restores the tailnet layout. A reverse proxy container (Caddy, nginx) was
  rejected: Tailscale's own path routing does the job with nothing new to run or update.
- **Sign-ups become invite-only: `SIGNUP_MODE=invite`.** A Better Auth `before` hook refuses `/sign-up/email`
  (the form and direct API calls alike) unless the email is in `ADMIN_EMAILS`, so a fresh server can still get its
  first admin; GitHub sign-in gets `disableSignUp`. Admins add people in Admin > Users, which creates accounts
  through the admin plugin and does not pass the hook. Unset or `open` keeps today's open sign-ups; any other
  value means invite, so a typo never opens a public server. The script sets it whenever Funnel goes on.
- **Rate limits work per visitor.** Funnel and serve set `X-Forwarded-For` to the visitor's real address
  (overwriting anything the client sent), and Next.js keeps it, so the existing form limits
  (`src/server/rate-limit.ts`, from the security review) and Better Auth's HTTP limits key on the real client. Better Auth's limits
  for `/sign-in/*`, `/sign-up/*` and the email endpoints are tightened explicitly.
- **Headers.** HSTS (one year, no subdomains) when the app's URL is HTTPS, and `Cross-Origin-Opener-Policy:
  same-origin`, on top of the existing CSP, `X-Frame-Options`, `nosniff`, `Referrer-Policy` and `Permissions-Policy`.
- **No new lab limits.** The owner asked that lab use stay as it is: the existing session and cluster caps, the
  waiting line and monthly minutes apply unchanged. Invite-only accounts are what keeps strangers out of the labs.

## Consequences

- Learners need nothing but a browser and an invitation. The owner manages access in the app (Admin > Users)
  instead of in Tailscale.
- The docs ports are a public, read-only, cookie-less proxy of kubernetes.io and helm.sh. Anyone can use it to
  read those sites through the server; the cost is a little bandwidth.
- Cookies are per host, not per port, so the app's session cookie also goes to the docs ports. It is `HttpOnly`
  and the docs proxy drops request cookies, so the docs sites' scripts cannot read it; this was already true on
  the tailnet.
- Anyone invited can start labs, and labs are privileged; the guide says to invite only people trusted with the
  server, as before.
- Funnel traffic is relayed by Tailscale, which limits its bandwidth; fine for text, terminals and docs pages.

## Addendum (2026-12-04): the funnel container

The owner asked for the app to have its own address on the same computer. A Tailscale node has one name, so the
stack can now run a second node: the optional `funnel` service (`tailscale/tailscale`, profile `funnel`), signed in
with `TS_AUTHKEY` once and kept signed in by the `funnel-state` volume. Its serve config
(`platform/funnel/serve.json`, with Tailscale's `${TS_CERT_DOMAIN}` placeholder) is the same layout as
`scripts/tailscale-funnel.sh`, proxying over the Compose network to `web`, `lab-controller` and `monitor` instead of
127.0.0.1. Userspace networking, so it needs no privileges or TUN device and works the same on Docker Desktop.
`scripts/tailscale-funnel.sh container <name>` writes the matching `.env`. The host's own Tailscale is then not
needed for the app at all.

