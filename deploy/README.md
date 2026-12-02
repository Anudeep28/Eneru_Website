# Deployment files

These are the **actual** files running the live site at <https://www.eneruopc.in>,
captured from the server so this repo can rebuild it.

> **Read this before using `nginx-eneruopc.conf`.** The nginx configs in this
> folder do **not** match the live deployment. The live host has no nginx, no
> inbound port 443, and CasaOS occupying port 80. TLS terminates at Cloudflare
> and traffic arrives through a Cloudflare Tunnel. See "Actual architecture"
> below; the nginx files are kept only for a VPS-style deploy where inbound
> 80/443 is available.

## Actual architecture (live)

```
Internet → Cloudflare edge (TLS) → Cloudflare Tunnel → http://127.0.0.1:3100
                                                          ↓
                                    Node/Express (systemd, user `eneru`)
                                                          ↓
                                    Postgres 18 container @ 127.0.0.1:5435
```

| Piece | Location |
|---|---|
| App | `/opt/eneru-crm` |
| Service | `eneru-crm.service` (systemd) |
| Database | Docker `eneru-postgres`, volume `eneru-pgdata` |
| Ingress | Cloudflare Tunnel, ingress entry → `http://localhost:3100` |
| Health | `GET /api/health` → `{"ok":true,"database":"connected"}` |

## Install order

```bash
# 1. host config (root)
sudo install -m 755 -o root -g root deploy/eneru-crm-preflight.sh /usr/local/bin/
sudo install -m 755 -o root -g root deploy/eneru-env-set        /usr/local/bin/
sudo install -m 644 -o root -g root deploy/eneru-crm.service    /etc/systemd/system/
sudo systemctl daemon-reload

# 2. database (postgres 18 needs the mount at /var/lib/postgresql, NOT .../data)
docker volume create eneru-pgdata
docker run -d --name eneru-postgres --restart unless-stopped \
  -p 127.0.0.1:5435:5432 --memory 2500m --memory-swap 2500m \
  -e POSTGRES_USER=crm_admin -e POSTGRES_PASSWORD='<generate>' -e POSTGRES_DB=eneru_crm \
  -v eneru-pgdata:/var/lib/postgresql postgres:18-alpine

# 3. app
cd /opt/eneru-crm && cp .env.example .env   # then fill it in
npm ci --omit=dev
npm run setup                                # migrations + catalogue + first admin

# 4. service
sudo systemctl enable --now eneru-crm
curl -fsS http://127.0.0.1:3100/api/health

# 5. backups
sudo install -d -m 750 -o "$USER" -g "$USER" /var/backups/eneru
sudo install -m 640 -o "$USER" -g "$USER" /dev/null /var/log/eneru-backup.log
sudo install -m 750 -o "$USER" -g "$USER" deploy/backup.sh /usr/local/bin/eneru-backup.sh
crontab -e   # 30 2 * * * /usr/local/bin/eneru-backup.sh >> /var/log/eneru-backup.log 2>&1
```

## The `.env` permission trap

The service runs as `eneru`; `.env` is edited by a different user. Hand-editing
rewrites the file and can reset its group, after which the service cannot read
it — `DATABASE_URL` reads empty and the app dies with **"Cannot reach
PostgreSQL"**, which points at the database and is the wrong lead. The service
then crash-loops.

`.env` must be `640` with group `eneru`. Never edit it by hand:

```bash
sudo eneru-env-set SMTP_PASS     # writes, repairs perms, restarts, verifies
```

`eneru-crm-preflight.sh` runs as `ExecStartPre` and refuses to start with a
specific message if `.env` is unreadable, and `StartLimitBurst=5` stops the
crash-loop from spinning forever.

## Files

| File | Purpose |
|---|---|
| `eneru-crm.service` | systemd unit — matches the live one |
| `eneru-crm-preflight.sh` | `ExecStartPre` guard for `.env` readability |
| `eneru-env-set` | safe `.env` editor (repairs perms, restarts, verifies) |
| `backup.sh` | nightly `pg_dump` inside the DB container, verified + pruned |
| `backup-offsite.sh` | pushes the newest dump to an rclone remote (inert until configured) |
| `deploy-eneru.sh` | pull → install → migrate → restart → verify |
| `nginx-eneruopc*.conf` | **not used on the live host** — kept for VPS deploys |

## Known gaps

- **Backups are local-only.** `/var/backups/eneru` is on the same disk as the
  database, so a disk failure loses both. Configure an rclone remote and
  schedule `backup-offsite.sh <remote>:` to close this.
- `nodemailer` ≤10.1.3 and `zod` <4.6.6 carry high-severity advisories. Both
  fixes are breaking major bumps and were not applied to the live app.
