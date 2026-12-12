# Deploying Eneru (website + CRM) on Ubuntu

This is the complete, copy-paste guide for putting **https://www.eneruopc.in** live on an Ubuntu server: the public 3D website at `/`, the CRM at `/login` and `/app`, both from one Node.js process behind nginx with a free Let's Encrypt certificate.

Tested assumptions: **Ubuntu 24.04 LTS** (22.04 works the same; commands differ only where noted), a server with at least **1 vCPU / 1.5 GB RAM / 20 GB disk**, a **sudo** user (the examples use `ubuntu`), and DNS access for `eneruopc.in`.

The app itself: Node.js 22, Express, PostgreSQL 16 or 17, vanilla front-end, no build step. One process serves the whole site — there is nothing else to deploy (no CDN, no separate static host).

Everything below is also available as ready-made files in [`deploy/`](../deploy):

| File | Purpose |
| --- | --- |
| `deploy/eneru-crm.service` | systemd unit |
| `deploy/nginx-eneruopc-bootstrap.conf` | HTTP-only nginx config, used to obtain the certificate |
| `deploy/nginx-eneruopc.conf` | final HTTPS nginx config |
| `deploy/backup.sh` | nightly PostgreSQL backup |

---

## 0. Before you touch the server: DNS

At your domain registrar / Cloudflare / Route 53, create these records (proxy **off / DNS only** at first, so Let's Encrypt can validate):

| Type | Name | Value |
| --- | --- | --- |
| A | `@` | your server's public IPv4 |
| A | `www` | your server's public IPv4 |
| AAAA | `@`, `www` | the IPv6 address, only if your server has one |

Check from your laptop:

```powershell
nslookup www.eneruopc.in
```

Wait until it returns the server IP before continuing. Certbot cannot issue a certificate for a name that does not point at the server yet.

> If you use Cloudflare, keep the orange cloud **off** until after the certificate is issued; turn it on afterwards with SSL mode **Full (strict)**.

---

## 1. Prepare the server

SSH in:

```bash
ssh ubuntu@YOUR_SERVER_IP
```

Update and install the basics:

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y curl git nginx postgresql postgresql-contrib ufw ca-certificates
```

Install Node.js 22 (NodeSource):

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v      # must print v22.x
npm -v
```

Firewall:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw --force enable
sudo ufw status
```

---

## 2. Create the database

Ubuntu's packaged PostgreSQL (16 on 24.04) is fine — the app needs PostgreSQL 13 or newer.

Pick a strong password and keep it somewhere safe (you will URL-encode it later):

```bash
sudo -u postgres psql
```

Inside the `psql` prompt:

```sql
CREATE USER crm_user WITH PASSWORD 'CHANGE-THIS-strong-password';
CREATE DATABASE eneru_crm OWNER crm_user;
\q
```

Make sure PostgreSQL only listens locally (default on Ubuntu):

```bash
sudo ss -ltnp | grep 5432
# should show 127.0.0.1:5432, not 0.0.0.0:5432
```

---

## 3. Put the code on the server

Run these from **your laptop**, in `C:\Users\PC\Documents\deepseek-harness\Anudeep_crm`. Use `scp` (Windows PowerShell has it) or `rsync` from WSL/Git Bash.

Create the directory first:

```bash
# on the server
sudo mkdir -p /var/www/eneru-crm
sudo chown ubuntu:ubuntu /var/www/eneru-crm
```

Copy the project (never copy `node_modules`, `.pgdata` or `.env` — the server gets its own):

```powershell
# Windows PowerShell, from the project folder
scp -r public server scripts deploy package.json package-lock.json README.md `
    ubuntu@YOUR_SERVER_IP:/var/www/eneru-crm/
scp -r docs ubuntu@YOUR_SERVER_IP:/var/www/eneru-crm/
```

`rsync` equivalent (WSL/Git Bash), which is better for later updates:

```bash
rsync -av --delete \
  --exclude node_modules --exclude .pgdata --exclude .pgdata.vrushali-copy \
  --exclude .env --exclude .npm-cache --exclude '.chrome-*' --exclude 'pg-*.log' \
  ./ ubuntu@YOUR_SERVER_IP:/var/www/eneru-crm/
```

Create the service account that will run the app:

```bash
# on the server
sudo adduser --system --group --home /var/www/eneru-crm --no-create-home --shell /usr/sbin/nologin eneru
sudo chown -R eneru:eneru /var/www/eneru-crm
```

Install dependencies as that account (its `$HOME` is the app directory, so npm's cache is writable):

```bash
cd /var/www/eneru-crm
sudo -u eneru npm ci --omit=dev
```

---

## 4. Configure `.env`

Create the production file:

```bash
sudo -u eneru nano /var/www/eneru-crm/.env
```

Paste this and replace the marked values:

```env
NODE_ENV=production
APP_PORT=3100
APP_HOST=127.0.0.1
APP_URL=https://www.eneruopc.in
TRUST_PROXY=true
COOKIE_SECURE=true

# NOTE: the password must be URL-encoded inside this URL.
# # -> %23   @ -> %40   / -> %2F   : -> %3A
DATABASE_URL=postgresql://crm_user:CHANGE-THIS-strong-password@127.0.0.1:5432/eneru_crm
DB_SSL=false

# Only used while no admin account exists (first `npm run setup`).
ADMIN_NAME=Anudeep
ADMIN_EMAIL=anudeep@eneruopc.in
ADMIN_PASSWORD='pick-a-strong-password-here'

SESSION_TTL_DAYS=7

# Client-facing email. Keep EMAIL_MODE=console until SMTP/Resend is set up.
EMAIL_MODE=console
EMAIL_FROM=Eneru <bhagyashree@eneruopc.in>
EMAIL_REPLY_TO=bhagyashree@eneruopc.in
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
RESEND_API_KEY=

# WhatsApp: link = preview + one-tap wa.me links (no API approval needed)
WHATSAPP_MODE=link
DEFAULT_COUNTRY_CODE=91
```

Lock it down:

```bash
sudo chown eneru:eneru /var/www/eneru-crm/.env
sudo chmod 600 /var/www/eneru-crm/.env
```

Common tripping points:

* **Special characters in the DB password must be URL-encoded** in `DATABASE_URL` — a raw `#` truncates the URL and you get `password authentication failed`.
* `COOKIE_SECURE=true` only works over HTTPS. If you test over plain `http://SERVER_IP:3100`, sign-in will fail; use the domain over HTTPS.
* Keep `APP_HOST=127.0.0.1` so only nginx can reach Node.

---

## 5. Create the schema and admin account

```bash
cd /var/www/eneru-crm
sudo -u eneru npm run setup
```

This applies migrations, seeds the AI service catalogue and defaults, and creates the admin account from `ADMIN_*`. It is safe to re-run at any time (it never deletes data).

Sanity check the app boots (optional, stop it with `Ctrl+C`):

```bash
sudo -u eneru env NODE_ENV=production node server/index.js
# then from another terminal: curl -s http://127.0.0.1:3100/api/health
```

Expected: `{"ok":true,"database":"connected",...}`.

---

## 6. Run it as a service

```bash
sudo cp /var/www/eneru-crm/deploy/eneru-crm.service /etc/systemd/system/eneru-crm.service
sudo systemctl daemon-reload
sudo systemctl enable --now eneru-crm
sudo systemctl status eneru-crm --no-pager
```

Logs:

```bash
sudo journalctl -u eneru-crm -f
```

The service restarts automatically on crash and on reboot.

---

## 7. nginx + HTTPS

### 7a. Bootstrap HTTP config (so Certbot can answer the challenge)

```bash
sudo cp /var/www/eneru-crm/deploy/nginx-eneruopc-bootstrap.conf /etc/nginx/sites-available/eneruopc.conf
sudo ln -sf /etc/nginx/sites-available/eneruopc.conf /etc/nginx/sites-enabled/eneruopc.conf
sudo rm -f /etc/nginx/sites-enabled/default
sudo mkdir -p /var/www/certbot
sudo nginx -t && sudo systemctl reload nginx
```

### 7b. Issue the certificate

```bash
sudo apt install -y certbot
sudo certbot certonly --webroot -w /var/www/certbot \
  -d www.eneruopc.in -d eneruopc.in \
  --email bhagyashree@eneruopc.in --agree-tos --no-eff-email
```

If this fails, the usual causes are: DNS not pointing at the server yet, port 80 blocked by a firewall/cloud provider security group, or another server block answering first. Fix that and re-run — it is safe to retry.

### 7c. Install the final HTTPS config

```bash
sudo cp /var/www/eneru-crm/deploy/nginx-eneruopc.conf /etc/nginx/sites-available/eneruopc.conf
sudo nginx -t && sudo systemctl reload nginx
```

What this config does:

* `https://www.eneruopc.in/` → website, `/login` → CRM, all proxied to Node on `127.0.0.1:3100`
* `https://eneruopc.in` → 301 to `https://www.eneruopc.in`
* `http://` → 301 to HTTPS, except `/.well-known/acme-challenge/` for renewals
* HSTS and basic security headers

Certificates renew automatically (the `certbot.timer` shipped with the package). Confirm:

```bash
systemctl list-timers | grep certbot
sudo certbot renew --dry-run
```

> On nginx 1.25+ you may see a deprecation note about `listen ... http2`. It still works, or replace it with `listen 443 ssl;` plus `http2 on;`.

---

## 8. Verify the deployment

```bash
curl -I https://www.eneruopc.in/
curl -fsS https://www.eneruopc.in/api/health
curl -fsS https://www.eneruopc.in/privacy >/dev/null && echo "privacy policy OK"
curl -I https://eneruopc.in/          # expect 301 to www
```

Open:

| URL | Expected |
| --- | --- |
| <https://www.eneruopc.in/> | the 3D website |
| <https://www.eneruopc.in/privacy> | privacy policy (canonical legal URL) |
| <https://www.eneruopc.in/login> | CRM sign-in (`anudeep@eneruopc.in` + the password from `.env`) |
| <https://www.eneruopc.in/app> | dashboard after sign-in |

Then, in the CRM: **Settings → Security** change the admin password, and **Settings → Business profile** check the business details.

**Website form check (this release):** submit one real enquiry from the site, confirm it appears as a **lead** in the CRM (source `Website`, follow-up set), then delete that test lead. The form is a public endpoint, so production rate-limits it to 5 requests per 10 minutes per IP; the owner alert email is best-effort (preview mode only logs it). No database migration is required for this release — `npm run setup` is a no-op — but the service **must be restarted** after `git pull`.

---

## 9. Bring your existing data from the laptop (optional)

Do this if you already entered real clients on the laptop and want them on the server.

**On the laptop** (stop the app first, `Ctrl+C`):

```powershell
$env:PGPASSWORD = 'your-local-db-password'   # the password from this laptop's .env DATABASE_URL
& "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe" `
  -h 127.0.0.1 -p 5435 -U crm_admin -d eneru_crm `
  -F c -f "$HOME\Desktop\eneru_crm.dump"
```

Copy it over and restore:

```bash
scp "$HOME\Desktop\eneru_crm.dump" ubuntu@YOUR_SERVER_IP:/tmp/
```

```bash
# on the server — replace the existing (empty) database contents
sudo -u postgres psql -c "DROP DATABASE eneru_crm WITH (FORCE);"
sudo -u postgres psql -c "CREATE DATABASE eneru_crm OWNER crm_user;"
sudo -u postgres pg_restore --no-owner --clean --if-exists -d eneru_crm /tmp/eneru_crm.dump

# let the app user use the restored objects
sudo -u postgres psql -d eneru_crm <<'SQL'
GRANT ALL ON SCHEMA public TO crm_user;
GRANT ALL ON ALL TABLES IN SCHEMA public TO crm_user;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO crm_user;
SQL

# apply any migrations added since the dump
cd /var/www/eneru-crm && sudo -u eneru npm run setup
sudo systemctl restart eneru-crm
```

Restoring the dump also restores the admin account and its password, so sign in with the **laptop** password afterwards, not the one in `.env`.

Delete the dump from the server when done: `rm /tmp/eneru_crm.dump`.

---

## 10. Backups

```bash
sudo install -m 750 -o eneru -g eneru /var/www/eneru-crm/deploy/backup.sh /usr/local/bin/eneru-backup.sh
sudo mkdir -p /var/backups/eneru
sudo chown eneru:eneru /var/backups/eneru
```

Schedule it nightly:

```bash
sudo crontab -u eneru -e
```

Add:

```cron
30 2 * * * /usr/local/bin/eneru-backup.sh >> /var/log/eneru-backup.log 2>&1
```

Run it once by hand to confirm:

```bash
sudo -u eneru /usr/local/bin/eneru-backup.sh
ls -lh /var/backups/eneru/
```

Then copy dumps **off** the server (rclone/Backblaze B2, rsync to your laptop, or a provider snapshot). A backup on the same disk is not a backup.

Restore from a dump:

```bash
sudo -u postgres pg_restore --no-owner --clean --if-exists -d eneru_crm /var/backups/eneru/eneru_crm-YYYYMMDD-HHMM.dump
```

---

## 11. Updating the site later

From the laptop, copy the changed files (or use the `rsync` command in section 3), then on the server:

```bash
cd /var/www/eneru-crm
sudo -u eneru npm ci --omit=dev          # only if dependencies changed
sudo -u eneru npm run setup              # applies new migrations
sudo systemctl restart eneru-crm
```

Website-only changes (`public/site/`) take effect immediately on the next page load — no restart needed; the server reads those files from disk.

To roll back, keep the previous copy of the folder (or `git` if you initialise a repo) and restore it the same way.

---

## 12. Monitoring & logs

```bash
sudo systemctl status eneru-crm
sudo journalctl -u eneru-crm -n 200 --no-pager
sudo tail -f /var/log/nginx/error.log
df -h                                   # disk space
```

* `/api/health` returns `{"ok":true,"database":"connected"}` — point a free uptime monitor (UptimeRobot, Better Stack) at `https://www.eneruopc.in/api/health`.
* The CRM's **Messages** screen shows failed emails/WhatsApp — the earliest warning of broken credentials.
* Enable unattended security updates:

```bash
sudo apt install -y unattended-upgrades
sudo dpkg-reconfigure --priority=low unattended-upgrades
```

---

## 13. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| **502 Bad Gateway** | Node isn't running or on the wrong port: `sudo systemctl status eneru-crm`, `sudo journalctl -u eneru-crm -n 50`. Check `APP_PORT` matches `proxy_pass` (3100). |
| Site loads but sign-in fails / loops | `COOKIE_SECURE=true` without HTTPS, or `APP_URL` wrong. Fix `.env`, `sudo systemctl restart eneru-crm`. |
| `password authentication failed` | Special characters in `DATABASE_URL` must be URL-encoded (`#` → `%23`). Verify with `psql "$DATABASE_URL" -c 'select 1'`. |
| `Cannot connect to PostgreSQL` | `sudo systemctl status postgresql`; confirm the database/user exist; `DB_SSL=false` for a local database. |
| Certbot: `Timeout during connect` | DNS not pointing to the server yet, port 80 closed (ufw/cloud security group), or proxy/Cloudflare in front. |
| Certbot: `Could not bind :80` | Something else is on port 80: `sudo ss -ltnp | grep :80`. |
| **403 CSRF** after login | Cookies not being sent: wrong domain, `COOKIE_SECURE` mismatch, or a proxy stripping `X-Forwarded-Proto` (`TRUST_PROXY=true`). |
| `npm ci` permission errors | Run it as `eneru` (`sudo -u eneru npm ci`), not root/sudo directly. |
| Website shows old content | Hard refresh (`Ctrl+Shift+R`); the app sends `no-store` for HTML in production. |
| Fonts/3D missing in the site | Everything is served by Node, so check the nginx `proxy_pass` and browser console for 404s. |
| Blank page / no 3D | WebGL unavailable or a JS error: check the browser console. The page is designed to stay readable without WebGL. |

---

## 14. Security checklist

- [ ] Admin password changed in the CRM after first sign-in.
- [ ] `COOKIE_SECURE=true`, `TRUST_PROXY=true`, `APP_URL=https://www.eneruopc.in` in `.env`.
- [ ] `.env` is `chmod 600`, owned by `eneru`.
- [ ] PostgreSQL listens on `127.0.0.1` only, with a strong password.
- [ ] `ufw` allows only SSH + Nginx Full; no direct access to port 3100.
- [ ] HTTPS with auto-renewal (`certbot renew --dry-run` passes).
- [ ] Nightly backups, copied off the server, restore tested once.
- [ ] SSH password login disabled (key-based only) and `sudo` used for admin work.
- [ ] SMTP/Resend domain verified before switching `EMAIL_MODE` away from `console`.

---

## Quick reference — the whole thing at a glance

```bash
# server
sudo apt update && sudo apt install -y nginx postgresql curl ufw
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
# … database, code copy, .env (sections 2–4) …
cd /var/www/eneru-crm && sudo -u eneru npm ci --omit=dev && sudo -u eneru npm run setup
sudo cp deploy/eneru-crm.service /etc/systemd/system/ && sudo systemctl enable --now eneru-crm
sudo cp deploy/nginx-eneruopc-bootstrap.conf /etc/nginx/sites-available/eneruopc.conf
sudo ln -sf /etc/nginx/sites-available/eneruopc.conf /etc/nginx/sites-enabled/eneruopc.conf
sudo rm -f /etc/nginx/sites-enabled/default && sudo nginx -t && sudo systemctl reload nginx
sudo certbot certonly --webroot -w /var/www/certbot -d www.eneruopc.in -d eneruopc.in --email bhagyashree@eneruopc.in --agree-tos --no-eff-email
sudo cp deploy/nginx-eneruopc.conf /etc/nginx/sites-available/eneruopc.conf
sudo nginx -t && sudo systemctl reload nginx
```

Then open **https://www.eneruopc.in** and sign in at **https://www.eneruopc.in/login**.
