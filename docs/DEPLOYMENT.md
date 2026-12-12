# Deployment & operations guide

> **Deploying to your Ubuntu server?** Use **[DEPLOYMENT-UBUNTU.md](DEPLOYMENT-UBUNTU.md)** — it is the complete end-to-end walkthrough (DNS, Node, PostgreSQL, systemd, nginx, HTTPS, data migration, backups). This document covers local/laptop options, delivery channels, backups and day-to-day operations in more detail.

This guide covers where the CRM runs, how to put it on your network or the internet, how to switch on real email/WhatsApp delivery, and how to protect and restore the data.

## 0. One domain, two surfaces

The server publishes both surfaces on the same origin, so **www.eneruopc.in** needs only one HTTPS entry point:

| Path | Served |
| --- | --- |
| `/`, `/site/*` | The public 3D company website and its assets |
| `/privacy` | Privacy policy (canonical legal URL; `/privacy-policy` redirects here) |
| `/login` | CRM sign-in (the site's top-right Login button links here) |
| `/app`, `/crm` | The CRM workspace (session required) |
| `/q/<token>`, `/q/<token>/pdf` | Public quotation page and PDF for clients |
| `/api/*` | JSON API used by the CRM |

Point both `eneruopc.in` and `www.eneruopc.in` at the server and redirect the apex to `https://www.eneruopc.in`. Set `APP_URL=https://www.eneruopc.in` so quotation links, emails and WhatsApp messages all use the public domain.

---

---

## 1. Hosting options

### A. Personal laptop (default, trusted Wi-Fi)

Best for starting out: no monthly server, full control, works offline.

1. Keep the laptop plugged in and awake while you work. In Windows Settings → System → Power, set *Screen and sleep* to “Never” when plugged in.
2. Start the database and app:
   ```powershell
   npm run db:start
   npm start
   ```
3. Note the `Network:` URL printed at startup (e.g. `http://192.168.0.216:3100`). Open it on your phone/tablet on the same Wi-Fi.
4. Allow the port through Windows Firewall once (PowerShell **as Administrator**):
   ```powershell
   New-NetFirewallRule -DisplayName "Eneru CRM" -Direction Inbound -Protocol TCP -LocalPort 3100 -Action Allow -Profile Private
   ```
5. Optional: make it start automatically with Task Scheduler → *Create Basic Task* → start a program `C:\Program Files\nodejs\node.exe` with argument `server\index.js` and “Start in” set to the project folder. Start PostgreSQL the same way or keep the service running.
6. Give the laptop a fixed LAN IP in your router's DHCP settings so `APP_URL` and bookmarks keep working.

**Limits while on a laptop:** the CRM is only reachable on your Wi-Fi, and client quotation links are LAN-only. If the laptop sleeps or the IP changes, links stop working. For client-facing links, use option B or C.

> ⚠️ The website is public by design and the login page is reachable by anyone who can reach the port. Use a strong admin password and do not expose this HTTP port directly to the internet.

### B. Publicly reachable in minutes: Cloudflare Tunnel

No port forwarding and HTTPS for free. The app still runs on the laptop.

1. Install `cloudflared` (Cloudflare Tunnel client) on Windows.
2. With the app running on port 3100:
   ```powershell
   cloudflared tunnel --url http://localhost:3100
   ```
3. Copy the generated `https://<random>.trycloudflare.com` URL.
4. In `.env` set:
   ```
   APP_URL=https://<random>.trycloudflare.com
   COOKIE_SECURE=true
   TRUST_PROXY=true
   ```
5. Restart `npm start`. Quotation links and WhatsApp/email messages now use the public HTTPS URL.
6. Quick tunnels change URL when restarted. For a permanent URL, create a named tunnel in the Cloudflare dashboard and point a subdomain (e.g. `www.eneruopc.in`) at `http://localhost:3100`.

### C. VPS or small cloud server (Ubuntu)

Runs 24/7 and is reachable anywhere. A 1–2 GB VPS is enough for a studio.

1. Install Node.js 20+ and PostgreSQL 17 on the server.
2. Create a database and user:
   ```bash
   sudo -u postgres psql -c "CREATE USER crm_user WITH PASSWORD 'a-strong-password';"
   sudo -u postgres psql -c "CREATE DATABASE eneru_crm OWNER crm_user;"
   ```
3. Copy the project to `/var/www/eneru-crm` (without `.pgdata` and `.env`), run `npm ci --omit=dev`.
4. Create `/var/www/eneru-crm/.env` with:
   ```
   NODE_ENV=production
   APP_HOST=127.0.0.1
   APP_PORT=3100
   APP_URL=https://www.eneruopc.in
   TRUST_PROXY=true
   COOKIE_SECURE=true
   DATABASE_URL=postgresql://crm_user:a-strong-password@127.0.0.1:5432/eneru_crm
   ADMIN_NAME=...
   ADMIN_EMAIL=...
   ADMIN_PASSWORD=...   # only needed for the very first setup
   EMAIL_MODE=smtp
   ... SMTP / WhatsApp values ...
   ```
5. `npm run setup` once (migrations + catalogue + first admin). Do **not** run `seed:demo` on production unless you want sample clients.
6. Run with systemd. Create `/etc/systemd/system/eneru-crm.service`:
   ```ini
   [Unit]
   Description=Eneru CRM
   After=network.target postgresql.service

   [Service]
   Type=simple
   User=www-data
   WorkingDirectory=/var/www/eneru-crm
   ExecStart=/usr/bin/node server/index.js
   Restart=always
   RestartSec=3
   Environment=NODE_ENV=production

   [Install]
   WantedBy=multi-user.target
   ```
   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now eneru-crm
   ```
7. Put nginx in front and issue a certificate:
   ```nginx
   server {
     listen 443 ssl;
     server_name www.eneruopc.in;
     client_max_body_size 2m;

     location / {
       proxy_pass http://127.0.0.1:3100;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Real-IP $remote_addr;
     }
   }
   ```
   Use Certbot for the TLS certificate, and redirect port 80 to 443.
8. Backups (see section 5) and `curl -fsS https://www.eneruopc.in/api/health`.

> The tunnel serves the whole app: the website opens at `https://www.eneruopc.in/` and the CRM at `https://www.eneruopc.in/login`. No separate website host is needed.

### D. Hosted PostgreSQL instead of a local database

Any PostgreSQL 13+ service works (Neon, Supabase, Railway, RDS, DigitalOcean Managed Postgres).

1. Create the database and copy its connection string.
2. In `.env`:
   ```
   DATABASE_URL=postgresql://user:password@host:5432/eneru_crm?sslmode=require
   DB_SSL=true
   ```
3. Run `npm run setup` from the app machine, then `npm start`.
4. Stop using `npm run db:start` for the local cluster; keep it for offline development only.
5. Enable the provider's automated backups. Use a pooled connection string where offered (PgBouncer/Neon pooler) if you run multiple app instances.

---

## 2. Delivery channels

The default configuration is **preview mode**: every message is prepared and stored in the Notification centre with a one-tap send link. This works with no accounts, no approvals and no risk of accidental sends. Switch to real delivery when you are ready.

### Email via SMTP (Gmail example)

1. Enable 2-Step Verification on the Google account, then create an **App password** (Google Account → Security → App passwords).
2. `.env`:
   ```
   EMAIL_MODE=smtp
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=your.address@gmail.com
   SMTP_PASS=the16characterapppassword
   EMAIL_FROM=Eneru <your.address@gmail.com>
   EMAIL_REPLY_TO=your.address@gmail.com
   ```
3. Restart the app. Open **Settings → Notifications**, send a test email to yourself, then check the Notification centre status.
4. Other providers: Outlook/Office 365 `smtp.office365.com:587`; Zoho `smtp.zoho.in:465` with `SMTP_SECURE=true`. Use the provider's SMTP host, port, TLS setting and app password.

Notes: Gmail has sending limits (~500/day for a personal account). Put a custom-domain mailbox (Google Workspace/Zoho) in `EMAIL_FROM` when you move to client-facing use. Check spam on first sends.

### Email via Resend

```
EMAIL_MODE=resend
RESEND_API_KEY=re_...
EMAIL_FROM=Eneru <bhagyashree@eneruopc.in>
```
Verify the sending domain in Resend first. No SMTP server needed.

### WhatsApp via Meta Cloud API

1. Create a Meta Business account and a WhatsApp Business app at [developers.facebook.com](https://developers.facebook.com/).
2. Add a phone number and get:
   * a permanent access token,
   * the **Phone number ID**.
3. `.env`:
   ```
   WHATSAPP_MODE=cloud
   WHATSAPP_CLOUD_TOKEN=EAAG...
   WHATSAPP_PHONE_NUMBER_ID=1234567890
   DEFAULT_COUNTRY_CODE=91
   ```
4. Restart and send a test WhatsApp from **Settings → Notifications**.

Important: Meta only allows a business to *initiate* a conversation using an **approved template message** (outside the 24-hour customer service window). This app can send a template if you set `WHATSAPP_TEMPLATE_NAME` (and `WHATSAPP_TEMPLATE_LANG`); the single template body parameter receives the composed message text. Create and get the template approved in Meta Business Manager first. If no template is set, the app sends a normal text message, which works for numbers that have messaged you in the last 24 hours (e.g. your own test number).

### WhatsApp via Twilio (good for trials)

1. Create a Twilio account and enable the WhatsApp sandbox (or a WhatsApp sender).
2. `.env`:
   ```
   WHATSAPP_MODE=twilio
   TWILIO_ACCOUNT_SID=AC...
   TWILIO_AUTH_TOKEN=...
   TWILIO_WHATSAPP_FROM=whatsapp:+14155238886
   ```
3. Join the sandbox from the client's phone (Twilio requires this in trial mode), then test from Settings.

### What the client receives

* **Welcome (on client creation):** WhatsApp message with a short itemised summary, quote total and private quote link; email with the same plus the PDF attached when a live email provider is configured.
* **Completion (on marking a work item complete):** a short WhatsApp and email saying the service is complete.
* **Thank-you note (when the last piece of work is finished):** a warm, personal note on WhatsApp and email, referencing the client, business, the services delivered and the project link, with an invitation to share feedback or refer another business. It is sent once per engagement, can be edited in **Settings → Message templates → Thank-you note**, and can be disabled in **Settings → Notifications**.
* Templates for all messages are editable in **Settings → Message templates**. Placeholders such as `{{client_name}}`, `{{grand_total}}`, `{{quote_link}}`, `{{services_list}}` and `{{engagement_total}}` are replaced automatically.

---

## 3. Quotation URLs

`APP_URL` controls every link inside emails/WhatsApp and the “View quotation” button.

* Laptop-only: `http://localhost:3100` (only this laptop can open links).
* LAN demo: `http://192.168.0.216:3100` (phones on the same Wi-Fi can open links).
* Real client use: a public HTTPS URL (Cloudflare Tunnel, VPS, etc.).

The Settings → Notifications screen shows a readiness badge for the configured URL (This laptop only / LAN only / Public HTTPS). Links use a 144-bit random token and the public page is `noindex`; the quotation deliberately hides vendor costs, your margin and software subscriptions.

---

## 4. Security checklist before real client data

- [ ] Change the admin password (Settings → Security) to a long unique password, and store it in a password manager.
- [ ] Never expose port 3100 directly on a public IP; use HTTPS (tunnel/nginx).
- [ ] Set `COOKIE_SECURE=true` and `TRUST_PROXY=true` when behind HTTPS.
- [ ] Keep `APP_HOST=0.0.0.0` only on trusted networks; use `127.0.0.1` behind a reverse proxy.
- [ ] Keep PostgreSQL bound to localhost (default) and password-protected (the bundled cluster uses `scram-sha-256`).
- [ ] Do not commit `.env` or `.pgdata` to git; store provider tokens in a password manager.
- [ ] Enable automated database backups and test a restore once.
- [ ] Remove sample data from Settings → Data before entering real clients.
- [ ] Review who has physical access to the laptop (browser sessions last 7 days).

---

## 5. Backup & restore

### Laptop / local cluster

Stop the app, then dump the database (PowerShell):

```powershell
$env:PGPASSWORD = 'your-local-db-password'   # from DATABASE_URL
& "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe" `
  -h 127.0.0.1 -p 5435 -U crm_admin -d eneru_crm `
  -F c -f "C:\Backups\eneru-crm-$(Get-Date -Format yyyyMMdd-HHmm).dump"
```

Schedule it weekly with Task Scheduler. Keep copies outside the laptop (OneDrive/Google Drive/external disk).

Restore:

```powershell
& "C:\Program Files\PostgreSQL\17\bin\pg_restore.exe" `
  -h 127.0.0.1 -p 5435 -U crm_admin -d eneru_crm `
  --clean --if-exists "C:\Backups\eneru-crm-20261201-0900.dump"
```

Verify with `npm run setup` (it only creates missing objects) and by opening the dashboard. For a full disaster recovery, create a new database first:
```powershell
& "C:\Program Files\PostgreSQL\17\bin\createdb.exe" -h 127.0.0.1 -p 5435 -U crm_admin eneru_crm_restore
# restore into it, then point DATABASE_URL at the new database
```

### Hosted database

* Neon/Supabase/RDS: enable automated backups/PITR in the provider dashboard and test a branch/restore.
* Manual: `pg_dump "$DATABASE_URL" -F c -f backup.dump` from any machine with PostgreSQL client tools.

---

## 6. Updating the app

```powershell
npm run db:stop          # optional but recommended
git pull                 # or copy the new files
npm install              # if dependencies changed
npm run db:start
npm run setup            # applies any new migrations — never deletes data
npm start
```

The schema is migrated by numbered files in `server/migrations/`; running `npm run setup` is idempotent. A destructive reset is available but requires explicit confirmation: `npm run db:reset -- --yes` (**deletes all data**).

---

## 7. Health & troubleshooting

| Symptom | Fix |
| --- | --- |
| “Cannot reach PostgreSQL” on start | Run `npm run db:start`; check `DATABASE_URL`, port 5435 and the DB password. If `db:start` is blocked by a restricted terminal, run `& "C:\Program Files\PostgreSQL\17\bin\pg_ctl.exe" -D ".pgdata" -l "pg-server.log" -o "-p 5435" -w start` from a normal PowerShell window. |
| Port 3100 already in use | Change `APP_PORT` in `.env`, restart; update the firewall rule. |
| Phone cannot open the app | Same Wi-Fi? Windows Firewall rule added? `APP_HOST=0.0.0.0`? Use the printed Network URL. |
| Quotation link opens only on laptop | Set `APP_URL` to the LAN/public URL and restart; check the badge in Settings → Notifications. |
| Email shows “Preview” | `EMAIL_MODE` is still `console`; configure SMTP/Resend and restart. |
| WhatsApp shows “Preview” / “Tap to send” | `WHATSAPP_MODE=link`; open the message and tap the WhatsApp button, or configure Cloud/Twilio. |
| Completion message shows “Failed” | Check provider credentials and the error in Messages; fix and press **Retry delivery**. |
| Message not arriving | WhatsApp Cloud requires an approved template for first contact; Gmail may filter to spam; check Notification centre status/error. |
| Sample data still visible | Remove from Settings → Data. |
| Forgot admin password | Stop the app, set a new `ADMIN_PASSWORD` in `.env`, and run the one-time command in the project to reset the hash (or restore a backup). Ask your developer for the reset snippet. |

---

## 8. What to monitor

* `/api/health` returns `{ ok: true, database: "connected" }` — use it for uptime checks (UptimeRobot/Better Stack).
* Notification centre: failed messages are the best early warning of broken email/WhatsApp credentials.
* Dashboard overdue counts and “Outsourced deliveries” — the operational heartbeat of the studio.
* Disk space for PostgreSQL backups and laptop power/uptime.
