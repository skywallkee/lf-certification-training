# Host LF Cert Trainer on your own server

This guide runs the whole platform on one Linux server at home, for you and a few people you invite, reached only
over [Tailscale](https://tailscale.com). Nothing is opened on your router and no domain is needed: the app lives at
`https://<server>.<your-tailnet>.ts.net`, with a real HTTPS certificate, for devices in your tailnet only.

Want people to use it **without installing Tailscale**? Set it up as below first, then follow
[Open it to the internet with Tailscale Funnel](#open-it-to-the-internet-with-tailscale-funnel).

It is written for **CentOS Stream 9** (Rocky Linux and AlmaLinux 9 work the same way) on a machine with about
**8 cores and 16 GB of RAM**, which runs three labs at once. To run it on a **Windows PC** as well, see
[Run it on a Windows PC](#run-it-on-a-windows-pc) at the end. Why it is built this way: [ADR 0024](adr/0024-self-hosting-over-tailscale.md).

| What | Where |
|------|-------|
| The app | `https://<server>.ts.net` |
| Lab terminal (WebSocket) | `https://<server>.ts.net:8443` |
| Docs pane: kubernetes.io, helm.sh | `https://<server>.ts.net:8444`, `:8445` |
| Status page (monitoring) | `https://<server>.ts.net:8446` |
| Mailpit fallback inbox, Postgres | `127.0.0.1:4025`, `127.0.0.1:4432` on the server only |
| Backups | `backups/` in the repository folder, plus an optional second copy |

> **Trust the people you invite.** Lab clusters run as privileged containers, and a learner has full `kubectl`
> access inside their cluster. Someone determined could use that to become root on the server. That is fine for
> you and a few friends on a private tailnet; it is the reason this setup is not meant for public sign-ups.
> Run it on a machine (or a VM) that holds nothing else you care about.

## 1. Prepare CentOS

Check the version (`cat /etc/os-release`). CentOS Linux 7 and 8 no longer get security updates; use Stream 9 or
later.

Install **Docker CE** from Docker's repository. Podman, CentOS's default, does not run the privileged k3s
containers the labs use.

```sh
sudo dnf remove -y docker docker-client docker-client-latest docker-common docker-latest docker-latest-logrotate \
  docker-logrotate docker-engine podman runc   # whatever of these is installed
sudo dnf -y install dnf-plugins-core git
sudo dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo
sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"     # then log out and back in
docker compose version              # 2.24 or later
```

Several k3s clusters on one machine need more inotify watchers than the default, or labs fail with "too many open
files":

```sh
sudo tee /etc/sysctl.d/90-lfct.conf <<'EOF'
fs.inotify.max_user_instances = 1024
fs.inotify.max_user_watches = 524288
EOF
sudo sysctl --system
```

Leave **SELinux** enforcing and **firewalld** on: everything listens on 127.0.0.1 and Tailscale brings its own
traffic in, so there is nothing to open. The backup folders are mounted with `:z` so SELinux allows the writes.

Plan for about **40 GB of free disk** (images, k3s images, the database and backups).

## 2. Install Tailscale

```sh
curl -fsSL https://tailscale.com/install.sh | sh
sudo systemctl enable --now tailscaled
sudo tailscale up
```

In the [Tailscale admin console](https://login.tailscale.com/admin/dns), turn on **MagicDNS** and **HTTPS
Certificates**. `tailscale status` now shows the server; its full name is under `DNSName` in
`tailscale status --json`.

## 3. Get the app and configure it

```sh
git clone https://github.com/skywallkee/lf-certification-training.git
cd lf-certification-training
scripts/selfhost-init.sh you@example.com
```

`selfhost-init.sh` writes `.env` (readable only by you) with random secrets, your Tailscale name in every URL, and
`COMPOSE_FILE=compose.yaml:compose.selfhost.yaml`, so plain `docker compose` commands use the self-hosting
settings. The email you pass becomes the admin account when you sign up with it. It never overwrites an existing
`.env`. Pass the name by hand if Tailscale is not up yet: `scripts/selfhost-init.sh you@example.com server.tail1234.ts.net`.

Open `.env` to set email (next section) and anything else; every option is commented there and in
[`.env.example`](../.env.example).

### Email

Sign-up verification and password resets need email that reaches real inboxes. Set an SMTP provider in `.env`:

```sh
# Gmail: turn on 2-step verification, create an app password, then (the password without spaces):
SMTP_URL=smtps://you%40gmail.com:the-app-password@smtp.gmail.com:465
MAIL_FROM=LF Cert Trainer <you@gmail.com>
```

Any provider with SMTP works (Brevo, Mailjet, SMTP2GO and others have free tiers): `smtps://` for TLS on 465,
`smtp://` for STARTTLS on 587. Write `@` in the user name as `%40`.

Without `SMTP_URL`, mail lands in the Mailpit inbox on the server, which only you can open (from your laptop:
`ssh -L 4025:127.0.0.1:4025 you@server`, then http://localhost:4025). That works for a couple of people if you
forward their verification links yourself.

## 4. Start it

```sh
docker compose up -d --build        # first build takes a while
docker compose ps                   # web, lab-controller, postgres, mailpit, narrator, db-backup, monitor and
                                    # monitor-agent running; setup exited 0
scripts/tailscale-serve.sh          # HTTPS on the tailnet: 443, 8443, 8444, 8445, and 8446 for the status page
```

Run `scripts/smoke.sh` on the server: it checks the app, its database, the lab controller and that the terminal
WebSocket at `LAB_TERMINAL_URL` accepts pages from `APP_URL`. Then open `https://<server>.ts.net` from any device in
your tailnet, sign up with the admin email, open Admin > System health (it opens the terminal connection from that
device's browser), and start a lab to check that the terminal and the Documentation tab work. Docker starts on boot, the containers restart on their
own, and `tailscale serve` keeps its settings across reboots.

## 5. Invite people

Each person installs Tailscale and signs in with their own account. Then either:

- **Share the machine** (admin console > Machines > the server > Share): they see only this server, nothing else
  of your network. Good for a few friends.
- or **invite them to your tailnet** as users.

Either way they can reach every port the server listens on in the tailnet. The app's ports are the only ones
`tailscale serve` publishes, but SSH or other services bound to all addresses would be reachable too. To limit
them to the app, add an access rule in the admin console (Access controls), for example with the server tagged
`tag:lfct`:

```json
{ "action": "accept", "src": ["group:learners"], "dst": ["tag:lfct:443,8443,8444,8445"] }
```

That rule leaves out 8446, so the status page stays yours (add a rule for yourself with 8446 if you use access rules).

They then sign up in the app like anyone else, or you add them yourself in **Admin > Users**: enter their name and
email, pick Learner or Admin, and either email them an invite link (they choose their password; the link works once,
for 7 days) or set a password for them. Without `SMTP_URL`, invites land in the Mailpit inbox on the server, so copy
the link from there and send it to them.

Admin > Users also makes someone an admin (or a learner again) and disables accounts. The site always keeps at least
one active admin. If you are ever locked out of Admin, make an account admin from the server:

```bash
docker compose exec postgres psql -U postgres -d lfct -c "UPDATE \"user\" SET role = 'admin' WHERE email = 'you@example.com';"
```

## Open it to the internet with Tailscale Funnel

[Tailscale Funnel](https://tailscale.com/kb/1223/funnel) publishes the app on the same
`https://<server>.<your-tailnet>.ts.net` address, but to the whole internet: anyone with the link opens it in a
normal browser, with no Tailscale app and no account in your tailnet. Still no router ports and no domain to buy;
the traffic comes in through Tailscale's relays. Why it is built this way: [ADR 0035](adr/0035-public-access-with-tailscale-funnel.md).

Funnel offers only three ports (443, 8443 and 10000), so the layout changes from the tailnet-only one:

| What | Address | Who can reach it |
|------|---------|------------------|
| The app | `https://<server>.ts.net` | everyone |
| Lab terminal (WebSocket) | `https://<server>.ts.net/terminal/...` (same port as the app) | everyone, with a valid lab token |
| Docs pane: kubernetes.io, helm.sh | `https://<server>.ts.net:8443`, `:10000` | everyone (a read-only copy of those two sites) |
| Status page (monitoring) | `https://<server>.ts.net:8446` | your tailnet only |
| Mailpit, Postgres, narrator | `127.0.0.1` on the server | the server only |

What changes in the app when it is public:

- **Sign-ups become invite-only** (`SIGNUP_MODE=invite`). Strangers who find the address can read the lessons,
  like before, but cannot make an account: the sign-up page says sign-ups are by invitation, GitHub sign-in no
  longer creates accounts, and the sign-up API refuses them too. You add people in **Admin > Users**. The emails in
  `ADMIN_EMAILS` can still sign up themselves, so a new server can get its first admin.
- **Sign-in and email forms are rate limited per visitor.** Tailscale passes each visitor's real address to the
  app, so the limits apply per person, not to everyone at once: 10 wrong passwords per account (30 per address)
  lock sign-in for 15 minutes, and sign-up, verification and reset emails are capped per address and per inbox.
  Better Auth's own API under `/api/auth` has its limits as well.
- **Browsers are told to use HTTPS only** for the address (HSTS), on top of the existing security headers
  (Content-Security-Policy with per-request nonces, no framing, nosniff, a strict referrer policy).
- **Labs work as before.** The same limits as on the tailnet (`LAB_MAX_ACTIVE_SESSIONS`, `LAB_MAX_CLUSTERS`, the
  waiting line and the monthly minutes) apply; Funnel adds no new ones.

> **Invite only people you trust with the server.** Lab clusters are privileged containers (see the note at the
> top), and that does not change with Funnel. Invite-only sign-ups are what keeps strangers out of the labs.

### 1. Allow Funnel in your tailnet (admin console, once)

1. Open the [Tailscale admin console](https://login.tailscale.com/admin/dns) > **DNS**: **MagicDNS** and **HTTPS
   Certificates** must be on (they are, if the tailnet setup above works).
2. Open **Access controls** (https://login.tailscale.com/admin/acls/file). The policy file needs a `nodeAttrs`
   entry that gives the `funnel` attribute to the server. New tailnets have this already; look for `"funnel"`. If it
   is missing, add it next to the other top-level sections and press **Save**:

   ```json
   "nodeAttrs": [
     { "target": ["autogroup:member"], "attr": ["funnel"] }
   ],
   ```

   `autogroup:member` lets every machine of your tailnet's members use Funnel. To allow only this server, tag it
   (Machines > the server > ... > Edit ACL tags, for example `tag:lfct`, which needs a `"tagOwners": {"tag:lfct":
   ["autogroup:admin"]}` entry) and use `"target": ["tag:lfct"]` instead. If a `nodeAttrs` section exists already,
   add the `{ ... }` line inside it rather than a second section.

If you skip this, the `tailscale funnel` command below prints a link to a page that turns Funnel on for you;
open it, approve, and run the script again.

### 2. Before you open it

- **Have your admin account.** Sign up with the `ADMIN_EMAILS` address over the tailnet first (or later; that
  email keeps working in invite mode).
- **Set up real email** ([Email](#email)): invitations and password resets go by email, and people outside your
  tailnet cannot see the server's Mailpit inbox.
- **Update the app** to a version with this section: `git pull && docker compose up -d --build`.

### 3. Turn it on (CentOS)

On the server, in the repository folder:

```sh
cd ~/lf-certification-training     # wherever you cloned it
scripts/tailscale-funnel.sh        # Funnel on, and .env updated to match (asks for your sudo password)
docker compose up -d               # restarts web and lab-controller with the new .env
scripts/smoke.sh                   # every required check should say ok, including "sign-ups are invite-only"
```

`tailscale-funnel.sh` replaces the tailnet-only `tailscale serve` layout with the one in the table above, and sets
three lines in `.env` (it keeps the old file as `.env.before-funnel`):

```sh
LAB_TERMINAL_URL=wss://<server>.ts.net
LAB_DOCS_URL=kubernetes.io=https://<server>.ts.net:8443,helm.sh=https://<server>.ts.net:10000
SIGNUP_MODE=invite
```

`sudo tailscale funnel status` shows what is public. The settings survive reboots. The first time, the address can
take a few minutes to resolve on the public internet.

**Check it from outside:** on your phone with Wi-Fi off (so it is not in your tailnet; also turn off the Tailscale
app if it has it), open `https://<server>.ts.net`. The home page loads, the sign-up page says sign-ups are by
invitation, and once you have an account, a lab's terminal and Documentation tab work. In a signed-in admin
browser, Admin > System health checks the terminal connection from that browser.

### 3b. Turn it on (Windows PC)

The same, in **Git Bash opened with "Run as administrator"**, in the repository folder:

```sh
scripts/tailscale-funnel.sh
docker compose up -d
scripts/smoke.sh
```

Or by hand in **PowerShell opened as administrator**: first set the three `.env` lines shown above (with your PC's
name, for example in Notepad: `notepad .env`), then:

```powershell
tailscale serve reset
tailscale funnel --bg --https=443 http://127.0.0.1:4000
tailscale funnel --bg --https=443 --set-path=/terminal http://127.0.0.1:4001/terminal
tailscale funnel --bg --https=8443 http://127.0.0.1:4011
tailscale funnel --bg --https=10000 http://127.0.0.1:4012
tailscale serve --bg --https=8446 http://127.0.0.1:4090
tailscale funnel status
docker compose up -d
```

The PC serves the app only while it is on, signed in and running Docker Desktop and Tailscale.

### Or: give the app its own address with the funnel container

Instead of running `tailscale funnel` on the computer itself, the stack can run its own Tailscale device: the
`funnel` service in `compose.yaml` (Tailscale's official image). It joins your tailnet as a separate machine with a
name you choose, for example `https://lf-cert-training.<your-tailnet>.ts.net`, and publishes the same layout as
above (the app and `/terminal` on 443, the docs pane on 8443 and 10000, the status page on 8446 for your tailnet
only). The computer keeps its own name, needs no `tailscale funnel` commands, and the address comes back by itself
after a restart. The computer does not even need Tailscale installed.

1. **Allow Funnel** in the policy file, as in [step 1](#1-allow-funnel-in-your-tailnet-admin-console-once)
   (`autogroup:member` covers this device too).
2. **Create an auth key**: admin console > **Settings** > **Keys** > **Generate auth key**. Leave Reusable and
   Ephemeral off, and press Generate. Copy the `tskey-auth-...` value (it is shown once). The key is used only for
   the first sign-in, so it may expire afterwards.
3. **Find your tailnet name**: admin console > **DNS** > **Tailnet DNS name**, for example `tail1234.ts.net`. The
   app's address will be `<name you pick>.<that>`.
4. **Write `.env` and start it.** On CentOS:

   ```sh
   scripts/tailscale-funnel.sh container lf-cert-training.tail1234.ts.net tskey-auth-XXXX
   docker compose up -d
   docker compose logs funnel      # "Startup complete" and no errors
   scripts/smoke.sh
   ```

   On Windows, in PowerShell in the repository folder:

   ```powershell
   & "$env:ProgramFiles\Git\bin\bash.exe" scripts/tailscale-funnel.sh container lf-cert-training.tail1234.ts.net tskey-auth-XXXX
   docker compose up -d
   docker compose logs funnel
   ```

   The script sets `APP_URL`, `LAB_TERMINAL_URL`, `LAB_DOCS_URL`, `SIGNUP_MODE=invite`, `TS_HOSTNAME`, `TS_AUTHKEY`
   and adds `funnel` to `COMPOSE_PROFILES` (the old file is kept as `.env.before-funnel`).
5. **Stop the computer's own Funnel** if you turned it on earlier (it would still serve the old address with the
   wrong settings): `sudo tailscale serve reset` on CentOS, `tailscale serve reset` in an administrator PowerShell
   on Windows.
6. **Turn off key expiry** for the new machine: admin console > **Machines** > `lf-cert-training` > ... > **Disable
   key expiry**. Otherwise Tailscale signs it out after 180 days and the address goes offline.

If the name is already taken in your tailnet, Tailscale adds `-1`; `docker compose logs funnel` and the Machines
page show the real name, and step 4 must use that one. To stop publishing, remove `funnel` from
`COMPOSE_PROFILES` in `.env` and run `docker compose stop funnel` (delete the machine in the admin console to
remove it for good). Everyone signs in again once after the address changes.

### Invite people

Admin > Users: add a person with their email; they get an email to set their password, then sign in at
`https://<server>.ts.net`. Nothing to install on their side.

### Turn it off

```sh
scripts/tailscale-funnel.sh off    # back to tailnet-only (the layout of scripts/tailscale-serve.sh), .env updated
docker compose up -d
```

`SIGNUP_MODE` stays `invite`; set it to `open` in `.env` if you want tailnet users to sign up themselves again.
In a hurry, `sudo tailscale serve reset` (Windows: `tailscale serve reset` as administrator) takes everything
offline at once, tailnet included; run `scripts/tailscale-serve.sh` to bring the tailnet back.

## Labs at once, and the waiting line

The defaults suit 16 GB: **3 labs or mock attempts at once, 6 clusters in all** (a three-cluster mock counts 3),
each cluster capped at 1.5 GB. When a start does not fit, the learner's button becomes **Join the line**; their
place shows on the page (and in the tab title), and their lab starts by itself on their turn. The line is first
come, first served. A learner who closes the page drops out after about 45 seconds. Admin > Labs shows slots,
clusters and how many are waiting.

Change it in `.env` and run `docker compose up -d`:

| RAM | `LAB_MAX_ACTIVE_SESSIONS` | `LAB_MAX_CLUSTERS` |
|-----|-----|-----|
| 8 GB | 1 | 3 |
| 16 GB | 3 | 6 |
| 32 GB | 6 | 14 |

`LAB_MAX_CLUSTERS` counts in units of one k3s node (about 600 MB). Most labs are one such node. Some labs run on
several nodes or on a kubeadm cluster, which has a real control plane, etcd and ssh to its nodes: a kubeadm control
plane counts 2 and every two worker nodes count 1, so the largest lab cluster (kubeadm with two workers, about
2 GB under load) counts 3. With the defaults, two of those run side by side. The kubeadm node image is built with
the rest by `docker compose up --build`; the first build downloads about 2.5 GB.

**AppArmor labs (CKS)** boot their nodes as small virtual machines with a kernel of their own (`vm: true`,
[ADR 0043](adr/0043-microvm-nodes-for-kubeadm-labs.md)), since CentOS and RHEL kernels have no AppArmor. They need
KVM on the host (`ls -l /dev/kvm`; on a machine that is itself a VM, nested virtualisation) and their node image,
which `up --build` skips: build it once with `docker compose build kubeadm-vm` (about 5 minutes and 3.5 GB). Each
such node holds 2 GB (`LAB_VM_MEMORY_MB`) and counts 3 units.

Each learner's lab time and mock exams are limited in the app, not in `.env`: Admin > Users sets the default for
everyone (300 lab minutes and 5 mock exams a day to start) and, per user, their own limit: unlimited, or a number
per day, week or month (UTC; weeks start on Monday).

## Backups

The `db-backup` service dumps the database to `backups/` when the stack starts and every 24 hours, keeping the
newest 14. Put a second copy on another disk or a NAS share mounted on the server:

```sh
# .env
BACKUP_COPY_DIR=/mnt/backup-disk/lfct
```

Back up by hand before changes, and restore, with the same scripts as on a laptop (they read `.env`):

```sh
scripts/db-backup.sh                 # backups/lfct-<time>.dump, never deleted automatically
scripts/db-restore.sh latest         # asks first, and saves the current database before replacing it
```

Keep `.env` safe too (a password manager is a good place): the backups are useless without the
`POSTGRES_PASSWORD`, and sign-ins break without `BETTER_AUTH_SECRET`.

## Monitoring and alerts

Two small services watch the platform and tell you when something needs you, together using about 20 MB of
memory: [Gatus](https://github.com/TwiN/gatus), which checks every service each minute, keeps a week of history,
shows a status page and sends the alerts, and a tiny agent (a shell script in a BusyBox container,
[`platform/monitor/agent.sh`](../platform/monitor/agent.sh)) that checks the server itself.
`selfhost-init.sh` turns them on with `COMPOSE_PROFILES=monitoring` in `.env`.

**The status page** is at `https://<server>.ts.net:8446` (after `scripts/tailscale-serve.sh`), or
http://127.0.0.1:4090 on the server. It shows each check, green or red, with its recent history and the reason
for each failure.

| Check | Fails when |
|-------|------------|
| Web app | `/api/health` does not answer 200, or the app cannot query the database |
| Database | Postgres does not accept connections |
| Lab controller | its `/health` does not answer (labs cannot start or reach their terminal) |
| Lesson narrator | its `/health` does not answer (videos fall back to the browser's voice) |
| Mail inbox | the Mailpit fallback inbox is down (checked every 5 minutes) |
| Disk space | less than 10% or 5 GB free on Docker's disk or a backup folder |
| Memory | less than 10% of the memory available to new programs |
| CPU load | the 15-minute load average is above 2 per CPU core |
| Backups | the newest automatic backup (or its second copy in `BACKUP_COPY_DIR`) is more than 2 hours late |

Each check alerts after **3 failures in a row** (about 3 minutes, so a restart or a short spike stays quiet), reminds
you every 6 hours while it stays down, and sends an all-clear once it passes again. If the agent stops, its four
checks turn red after 5 minutes.

**Email alerts** need nothing more: once `SMTP_URL` is set for the app's own mail, alerts go to the `ADMIN_EMAILS`
address through it. Send them somewhere else with `ALERT_EMAIL_TO` (several addresses separated by commas), or
through another server with `ALERT_SMTP_URL`. Without `SMTP_URL` they land in the Mailpit inbox on the server.

**Phone push** through [ntfy](https://ntfy.sh), free and without an account: install the ntfy app (Android, iOS)
and subscribe to a topic, then set the same topic in `.env`. `selfhost-init.sh` suggests a random one (topics on
ntfy.sh are public to anyone who knows the name, so do not pick a guessable one):

```sh
# .env
ALERT_NTFY_TOPIC=lfct-3f9a1c0b7e2d4a6f58
# ALERT_NTFY_URL=https://ntfy.example.com   your own ntfy server instead
# ALERT_NTFY_TOKEN=tk_...                   for a protected topic
```

**When the whole server is down** (power, network, a crash), nothing on it can send an alert. For that, point
`MONITOR_HEARTBEAT_URL` at an outside dead man's switch such as a free [healthchecks.io](https://healthchecks.io)
check (period 5 minutes, grace 10). Gatus calls it every 5 minutes, and healthchecks.io emails you (or pushes
through ntfy and others) when the calls stop.

```sh
# .env
MONITOR_HEARTBEAT_URL=https://hc-ping.com/your-check-uuid
```

Tune the thresholds with `MONITOR_DISK_MIN_FREE_PERCENT`, `MONITOR_DISK_MIN_FREE_GB`,
`MONITOR_MEMORY_MIN_AVAILABLE_PERCENT` and `MONITOR_LOAD_PER_CORE` (see [`.env.example`](../.env.example)). After
changing anything here, run `docker compose up -d`: the agent rewrites the alert settings when it starts, and Gatus
picks them up within a minute. `docker compose logs monitor-agent` says where alerts go.

**Already running from before monitoring existed?** Add `COMPOSE_PROFILES=monitoring` to `.env`, then run
`docker compose up -d` and `scripts/tailscale-serve.sh` again.

To try an alert, stop a service for a few minutes (`docker compose stop narrator`), watch it turn red, and start it
again (`docker compose start narrator`) for the all-clear.

## Update

```sh
cd lf-certification-training
scripts/db-backup.sh
git pull
docker compose up -d --build
```

Migrations and content load run automatically in the `setup` step. Running labs end when the controller restarts.

## Troubleshooting

| Symptom | Check |
|---------|-------|
| Windows: `compose file "compose.yaml:compose.selfhost.yaml" ... is invalid` | add `COMPOSE_PATH_SEPARATOR=:` to `.env` (newer `selfhost-init.sh` writes it) |
| A required variable is missing | `docker compose config` names it; run `scripts/selfhost-init.sh` or set it in `.env` |
| The page does not load | `tailscale serve status`; `docker compose ps`; is MagicDNS on, and is the device in the tailnet? |
| Something does not work and you do not know what | `scripts/smoke.sh` on the server, and Admin > System health in the browser that has the problem |
| Terminal stays on "connecting" | Admin > System health in that browser names the cause; `LAB_TERMINAL_URL` must be `wss://<server>.ts.net:8443`, and port 8443 must be in `tailscale serve status` |
| The Documentation tab is blank | `LAB_DOCS_URL` must name 8444 and 8445 on the same server name; ports 4011 and 4012 must be up (`docker compose logs lab-controller`) |
| Labs fail with "too many open files" | the inotify settings in step 1 |
| Labs never start | `docker compose logs lab-controller`; free memory with `free -h` |
| No emails arrive | `docker compose logs web` shows SMTP errors; check `SMTP_URL`, and the Mailpit inbox |
| No alerts arrive | `docker compose logs monitor-agent` names the alert channels; `docker compose logs monitor` shows send errors |
| Funnel: the address does not load outside the tailnet | `sudo tailscale funnel status` lists 443, 8443 and 10000 as Funnel on; the policy file has the `funnel` node attribute; wait a few minutes after the first time |
| Funnel: terminal stays on "connecting" | `LAB_TERMINAL_URL` must be `wss://<server>.ts.net` (no port) and `/terminal` must be in `tailscale funnel status`; then `docker compose up -d` |
| Funnel: Documentation tab is blank | `LAB_DOCS_URL` must name 8443 and 10000 (not 8444 and 8445) |
| Funnel container: the address does not load | `docker compose logs funnel` (a used or invalid `TS_AUTHKEY` shows here; make a new key, remove the old state with `docker compose rm -sf funnel` and `docker volume rm lfct_funnel-state`, and start again); the name in `APP_URL` must match the machine name |
| Funnel: someone cannot sign up | Expected with `SIGNUP_MODE=invite`: add them in Admin > Users |
| The status page does not load | `docker compose ps monitor`; is `COMPOSE_PROFILES=monitoring` in `.env`, and 8446 in `tailscale serve status`? |

Logs: `docker compose logs -f web lab-controller` (each container keeps at most 50 MB of logs).

## Run it on a Windows PC

The same app runs on a Windows PC with Docker Desktop, either just for you on that PC or, like the server, for your
tailnet. The two installs are independent: each has its own database and accounts.

**Prepare Windows once.**

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) with the WSL 2 backend (the default)
   and [Git for Windows](https://git-scm.com/download/win), which brings Git Bash for the scripts.
2. Give Docker's VM enough memory and the inotify limits k3s needs. Create or edit `%UserProfile%\.wslconfig`:

   ```ini
   [wsl2]
   memory=20GB
   kernelCommandLine = sysctl.fs.inotify.max_user_instances=1024 sysctl.fs.inotify.max_user_watches=524288
   ```

   Then run `wsl --shutdown` in PowerShell and start Docker Desktop again. WSL 2 otherwise takes half of the RAM
   at most; 20 GB of 32 leaves Windows comfortable.
3. Clone the repository in Git Bash (`git clone https://github.com/skywallkee/lf-certification-training.git`). The
   repository's `.gitattributes` keeps the scripts' line endings right.

**Just you, on this PC.** Copy `.env.example` to `.env`, set the lab limits for the PC, and start it:

```sh
cp .env.example .env
echo "LAB_MAX_ACTIVE_SESSIONS=4" >> .env    # 32 GB PC with memory=20GB for WSL: 4 labs, 8 clusters
echo "LAB_MAX_CLUSTERS=8" >> .env
docker compose up -d --build
```

Open http://localhost:4000. This is the laptop setup from the [README](../README.md): it starts empty (set
`ADMIN_EMAILS` in `.env` to your email before you sign up, to be the admin), with the Mailpit inbox at
http://localhost:4025 for emails and the docs pane at `*.localhost`. It is only reachable from this PC. Older versions
seeded sample logins with a known password; the setup job deletes them on its next start, and
`scripts\remove-sample-data.ps1` deletes them from a running stack right away. Add `COMPOSE_PROFILES=monitoring`
for the status page at http://localhost:4090 and alerts ([Monitoring and alerts](#monitoring-and-alerts)); its
memory and load checks measure Docker's WSL VM, not the whole PC.

**Your tailnet, like the server.** Install [Tailscale for Windows](https://tailscale.com/download/windows), sign
in, and turn on MagicDNS and HTTPS Certificates (step 2 above). Then, in Git Bash in the repository folder:

```sh
LAB_MAX_ACTIVE_SESSIONS=4 LAB_MAX_CLUSTERS=8 scripts/selfhost-init.sh you@example.com your-pc.tailXXXX.ts.net
docker compose up -d --build
scripts/tailscale-serve.sh     # from Git Bash opened with "Run as administrator"
```

Pass the PC's Tailscale name (shown in the Tailscale app or the admin console) if the script cannot read it. If
the PC already has a laptop-style `.env`, move it away first, and run `docker compose down` (add `-v` only if you
are fine losing that database), since the self-hosting setup creates the database with a new password. Everything
else in this guide (email, inviting people, backups, monitoring, updates) works the same; in `.env`, `BACKUP_COPY_DIR` takes a
Windows path such as `D:/lfct-backups`.

| Windows RAM | `memory=` in `.wslconfig` | `LAB_MAX_ACTIVE_SESSIONS` | `LAB_MAX_CLUSTERS` |
|-----|-----|-----|-----|
| 16 GB | 10GB | 2 | 4 |
| 32 GB | 20GB | 4 | 8 |
| 64 GB | 40GB | 8 | 18 |

The PC serves the app only while it is on and Docker Desktop is running. Turn on "Start Docker Desktop when you
sign in" in Docker Desktop's settings if it should come back after a restart.
