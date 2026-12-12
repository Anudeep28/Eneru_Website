# Eneru — website + CRM

Two things in one app, served from one domain (**www.eneruopc.in**):

1. **A 3D company website** at `/` — a scroll-through presentation of Eneru's AI practice in seven chapters, with an interactive estimate example and a top-right **Login** button.
2. **The CRM** behind that button at `/login` (app at `/app` and `/crm`) — clients, work, automated quotations, WhatsApp/email updates, deadlines and cost usage, for a one-person AI studio.

Every engagement is a **custom build**: scoped to the client's requirement, quoted once, deployed directly on their systems, and handed over with the source — no subscriptions or per-seat pricing. The website, the service catalogue and the CRM's default quotation terms are written for that model.

Both run on one Node.js server with one PostgreSQL database. Nothing is sent anywhere unless you configure email/WhatsApp delivery.

![Dashboard](docs/screenshots/desktop-dashboard.png)

---

## Quick start (this laptop)

```powershell
cd "C:\Users\PC\Documents\deepseek-harness\Anudeep_crm"

npm install            # once
npm run db:start       # start the project's own PostgreSQL cluster (port 5435)
npm run setup          # migrations + catalogue + defaults (safe to re-run)
npm start              # http://localhost:3100
```

Then open:

| URL | What it is |
| --- | --- |
| <http://localhost:3100/> | The public website (eneruopc.in) |
| <http://localhost:3100/login> | CRM sign-in (the Login button in the site's top-right corner) |
| <http://localhost:3100/app> | The CRM workspace (after signing in) |

**First login**

* Email: `anudeep@eneruopc.in`
* Password: set in `.env` → `ADMIN_PASSWORD` (the one used when the admin account was first created).

> Change it immediately in **Settings → Security → Change password**.

Useful commands:

```powershell
npm run db:status      # is PostgreSQL running?
npm run db:stop        # stop the project database
npm run setup          # apply migrations / defaults again
npm run seed:demo      # load 10 realistic sample AI-studio clients
npm start              # start the app (site + CRM)
npm test               # full API workflow test on a throwaway database
```

To explore the CRM with sample data, run `npm run seed:demo`: 7 active and 3 completed sample clients, 32 work items, 18 software subscriptions, activity and messages. Remove them any time in **Settings → Data → Remove sample data**; real clients are never touched.

> **If `npm run db:start` cannot start the cluster**, PostgreSQL on Windows may be blocked by a restricted terminal (it spawns its own child processes). Run this once from a normal PowerShell window, then `npm start`:
>
> ```powershell
> & "C:\Program Files\PostgreSQL\17\bin\pg_ctl.exe" -D ".pgdata" -l "pg-server.log" -o "-p 5435" -w start
> ```

### Open it on your phone or tablet

The app listens on your LAN. While the laptop is on the same Wi-Fi, open the `Network:` URL printed by `npm start` (for example `http://192.168.0.216:3100`). Set `APP_URL` in `.env` to that same address so quotation links work on other devices.

---

## The website (`public/site`)

A hand-built, dependency-free 3D site: one WebGL canvas behind seven scroll chapters, no build step, no external images, fonts bundled. The only libraries are Three.js (MIT, vendored) and three OFL fonts.

| Chapter | What it does |
| --- | --- |
| **01 Arrival** | A 3D transformer architecture — input tokens queued, flowing through attention and MLP layers, with a data spine and a next-token leaving the stack. The studio plate and how we work sit beneath the copy. |
| **02 The model** | “All models are false, some are useful.” A worked example comparing three ways to estimate the same custom build — the average, the line-item estimate and the memorised history — against twelve past builds and the next one. The 3D surface follows the selected estimate: flat, useful, then overfit. |
| **03 Capabilities** | One faceted crystal with six faces — AI solutions, AI inside software, fine-tuning, RAG, chatbots, web & product. Select a face for its specification sheet. |
| **04 Use cases** | A Matrix-style wall of falling glyphs in 3D — endless possibility — with the six use cases that earn their keep listed alongside. |
| **05 Stack** | Eight selectable elements of the actual toolchain, plus an honest “what we do not promise” panel. |
| **06 Process** | The six-step engagement pipeline, with a signal travelling along it, and the commercial model: custom scope, one fixed quote, deployed on your systems, no subscription. |
| **07 Contact** | A portal behind the enquiry form. |

*Between the chapters:* a **Proof** band (evidence of method + what you get), a **Commercial model** band (scoping sprint → fixed build quote → build & handover, no subscription) and a **FAQ** section. These are DOM-only sections: they do not change the seven 3D rooms or the chapter rail.

Details worth knowing:

* **Login is in the top-right corner** of the header (and in the mobile menu) and points at `/login`.
* **Play the tour** lives in the footer (and the mobile menu); it auto-advances the chapters like a presentation — scrolling, a key press or Esc stops it.
* **Drag to look around**; scroll or use arrow keys to travel. The rail on the right tracks the chapter.
* Select 3D objects (crystal faces, chips) with the mouse — every object is also available in the page interface, so nothing depends on hitting a 3D target. The use-case chapter's glyph rain is ambient; use its list.
* **The primary CTA is WhatsApp-first** when a number is configured; until then it falls back to the enquiry form, so no broken link is ever published.
* Deep links: `?room=0…6` opens a chapter directly; `#proof`, `#engagement` and `#faq` jump to the sections between chapters.
* No-WebGL, JS-off and reduced-motion visitors still get readable chapters; all content is in the DOM.
* The site has **no inline scripts**, so the app's strict Content-Security-Policy applies unchanged.

The chapter copy, capabilities, stack, use cases, process, proof band, commercial model, FAQ and contact details all live in `public/site/js/data.js`. Edit that one file to change what the site says; the interface and the 3D world both read from it.

**Privacy policy:** live at **`/privacy`** (canonical `https://www.eneruopc.in/privacy`), linked from the footer, the enquiry consent line and the CRM sign-in page. It is a standalone, JavaScript-free page in `public/site/privacy.html` using `public/site/css/legal.css`; `privacy-policy` and `privacy.html` redirect to the canonical URL. Update the effective date and any retention/practice details in that file after a legal review.

**Set the WhatsApp number** in `data.js` → `contact.whatsapp` (international format, digits only, e.g. `9198…`). While it is empty the site shows the form CTA and hides WhatsApp links. Also set the business phone in **CRM → Settings → Business profile** so quotations match.

### How a website enquiry reaches you

1. The visitor submits the form (name, mobile, email, capability, where the data lives, the problem).
2. The site posts it to `POST /api/public/enquiry` — rate-limited, honeypot-protected and de-duplicated.
3. It becomes a **lead in the CRM** (`status: lead`, source `Website`, follow-up scheduled in the configured 10:00 IST window) and appears in the lead pipeline.
4. You get one alert email when email delivery is configured (preview mode logs it instead). No automatic message is sent to the enquirer, and no quotation is created until you confirm the lead.
5. A second enquiry from the same person within 24 hours is appended to the existing lead instead of creating a duplicate.

---

## What the CRM does

| Area | What you get |
| --- | --- |
| **Clients** | New client form with name, business, mobile, email, address, next meeting and notes. |
| **Work & services** | Multiple services per client from a 15-service AI catalogue plus custom services. Each has status, priority, service type (one-time, short-term, long-term, monthly, weekly, daily), editable due date, vendor/outsourced business, outsourced amount, your quoted amount and auto-calculated total. |
| **Software & subscriptions** | Unlimited software rows per service with vendor, subscription amount and billing cycle (weekly/monthly/quarterly/yearly/one-time) — API credits, vector databases, GPU hours, tooling. |
| **Quotations** | Automatic quote number (`EN-2026-1001`), branded public quotation page and PDF, itemised services and totals, configurable tax, validity, terms and payment terms. |
| **Client notifications** | On client creation, a welcome message plus the quotation is prepared for **WhatsApp and email**. When a work item is completed, a completion message is prepared for both channels. When the **last piece of work is finished**, a warm, personalised thank-you note is sent once on WhatsApp and email. |
| **Dashboard** | Overdue, due today and due-this-week counts, a priority queue, outsourced deliveries expected today with the vendor name, upcoming meetings, recent completions and an activity feed. |
| **History** | Completed clients keep every detail — work, amounts, quote, messages and timeline. |
| **Usage & costs** | Per-service quoted value with studio/outsourced split, category chart, client consumption, monthly trend and normalised monthly/yearly software spend. |
| **Settings** | Business identity, quotation defaults, message templates, delivery status, service catalogue, admin profile/password and data tools. |
| **Security** | Admin login with scrypt password hashing, database-backed sessions, CSRF protection, login rate limits, strict security headers (CSP included) and expiring sessions. |

### Screens

| Desktop | Mobile |
| --- | --- |
| ![Clients](docs/screenshots/desktop-clients.png) | ![Mobile dashboard](docs/screenshots/mobile-dashboard.png) |
| ![New client](docs/screenshots/desktop-new-client.png) | ![Mobile new client](docs/screenshots/mobile-new-client.png) |
| ![Quotation](docs/screenshots/desktop-quotation.png) | ![Mobile quotation](docs/screenshots/mobile-quotation.png) |

### Screens of the website

| | |
| --- | --- |
| ![Arrival](docs/screenshots/site-01-arrival.png) | ![The model](docs/screenshots/site-model-line-item.png) |
| ![Capabilities](docs/screenshots/site-03-capabilities.png) | ![Contact](docs/screenshots/site-07-contact.png) |
| ![Proof band](docs/screenshots/site-proof.png) | ![Commercial model](docs/screenshots/site-engagement.png) |
| ![Privacy policy](docs/screenshots/site-privacy.png) | ![FAQ](docs/screenshots/site-faq.png) |

---

## Daily workflow

1. **Add a client** → *New client*. Add their details and one or more services with due dates, vendor costs, your amounts and software. The live quotation summary shows the total. Save — the welcome message + quotation are queued for WhatsApp and email.
2. **Open the Dashboard** every morning. The priority queue is ordered by due date; the red/amber cards show overdue and today's work. *Outsourced deliveries* lists vendor work expected today or already overdue, with the vendor name and amount.
3. **Work the client page.** Mark a work item complete with one click. The completion message is prepared for WhatsApp and email, and the client's history is updated. When the **last open work item** is completed, a thank-you note is prepared automatically for both channels.
4. **Send messages.** In preview mode, open **Messages** (Notification centre), inspect exactly what the client will receive and tap *Open in WhatsApp* / *Open in mail app*. With SMTP/WhatsApp API configured, delivery is automatic.
5. **Mark the client completed** when the engagement is over. They move to **History** with all information intact. Reopen any time (reopening starts a new engagement, so a future final completion can send a fresh thank-you note).
6. **Review Usage & costs** monthly to see which services, clients and software subscriptions are consuming the most.

### How quotations work

* Quote numbers look like `EN-2026-1001` and are generated automatically (prefix configurable).
* Each client gets a private, unguessable link (`/q/<token>`) and a matching PDF (`/q/<token>/pdf`).
* The client-facing quotation shows **services, due dates, service totals, tax and grand total only**. Vendor costs, your margin and software subscriptions stay internal.
* The public page is print-ready and mobile-friendly; the PDF is A4, paginated and attached to the email when email delivery is enabled.
* Tax %, label, validity days, intro, terms and payment terms are editable in **Settings → Quotation**.

### How notifications work

* Every message is stored in **Messages (Notification centre)** with channel, recipient, status and full body.
* Statuses: `Queued` → `Sent` / `Preview` (simulated) / `Failed` (with retry). Failed messages retry up to 3 times with backoff.
* **Preview mode is the default.** Nothing leaves the laptop; each message has a one-tap send link (`wa.me` / `mailto:`).
* Enable real delivery by editing `.env` (see [Deployment](docs/DEPLOYMENT.md#delivery-channels)) and restarting. Email: SMTP or Resend. WhatsApp: Meta Cloud API or Twilio.
* Welcome and completion messages are deduplicated. The **thank-you note** is sent once per engagement when every piece of scope is complete, is editable in **Settings → Message templates**, and can be switched off entirely.

### How usage costs are calculated

* Service value = **outsourced amount + my quoted amount** (or the line total stored on the work item); cancelled work is excluded.
* Software monthly equivalent = monthly + yearly/12 + quarterly/3 + weekly × 52/12. One-time costs are shown separately.
* Service totals are shown with the studio/vendor split and their share of total quoted value.

---

## Taking it live on www.eneruopc.in

**The full Ubuntu walkthrough is in [docs/DEPLOYMENT-UBUNTU.md](docs/DEPLOYMENT-UBUNTU.md)** — from a blank server to HTTPS: DNS, Node 22, PostgreSQL, systemd, nginx, Let's Encrypt, data migration from the laptop, backups and updates. Ready-made configs live in [`deploy/`](deploy).

In short, one server serves both the site and the CRM, so the domain needs a single HTTPS entry point:

1. Point DNS: `A` records for `eneruopc.in` and `www.eneruopc.in` at the server IP. Redirect the apex to `https://www.eneruopc.in`.
2. On the server set:
   ```env
   NODE_ENV=production
   APP_HOST=127.0.0.1
   APP_PORT=3100
   APP_URL=https://www.eneruopc.in
   TRUST_PROXY=true
   COOKIE_SECURE=true
   ```
3. `npm ci --omit=dev`, `npm run setup`, run under systemd.
4. Terminate TLS at nginx for `www.eneruopc.in` and proxy to `127.0.0.1:3100` (bootstrap + final configs provided).

For laptop-only or Cloudflare Tunnel options, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## Configuration

All configuration lives in `.env` (copy from `.env.example`). Key values:

| Variable | Purpose |
| --- | --- |
| `APP_PORT` / `APP_HOST` | App port and bind address (`0.0.0.0` allows phones on the LAN). |
| `APP_URL` | Base URL used inside quotation links. `https://www.eneruopc.in` in production. |
| `DATABASE_URL` | PostgreSQL connection string (project cluster on port **5435**, or a hosted database). |
| `PG_BIN`, `PG_DATA`, `PG_PORT` | Paths for the local cluster (`npm run db:start`). |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Only used while no admin exists (first `npm run setup`). |
| `SESSION_TTL_DAYS`, `COOKIE_SECURE`, `TRUST_PROXY` | Sessions and HTTPS behaviour. |
| `EMAIL_MODE` | `console` (preview), `smtp` or `resend`. |
| `WHATSAPP_MODE` | `link` (preview + one-tap send), `cloud` (Meta) or `twilio`. |
| `DEFAULT_COUNTRY_CODE` | Used to build WhatsApp links for 10-digit numbers (default `91`). |

Business profile, quotation settings, message templates and notification switches are editable in the UI and stored in PostgreSQL. Provider credentials stay in `.env`.

---

## Data & backups

Data lives in PostgreSQL. The local cluster stores its files in `.pgdata` (port 5435, excluded from git). The folder `.pgdata.vrushali-copy` is the copied database that came with the original project; it is **not used** any more and can be deleted once you are happy with the fresh Eneru database.

```powershell
# stop the app first (Ctrl+C), then:
& "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe" `
  -h 127.0.0.1 -p 5435 -U crm_admin -d eneru_crm `
  -F c -f "backup-$(Get-Date -Format yyyyMMdd).dump"
```

Restore into an empty database:

```powershell
& "C:\Program Files\PostgreSQL\17\bin\pg_restore.exe" `
  -h 127.0.0.1 -p 5435 -U crm_admin -d eneru_crm `
  --clean --if-exists "backup-20261201.dump"
```

For a hosted database, use the provider's automated backups and point `DATABASE_URL` at it.

---

## Testing

```powershell
npm test
```

Creates a throwaway `eneru_crm_test` database, applies the schema, boots the app on a random port and checks 29 behaviours: auth/CSRF, client + quote creation, welcome & completion messages on both channels, the automatic thank-you note when the last work item is finished (including direct client completion), PDF/HTML quotation, dashboard, usage maths, tax, catalogue management, history, logout, and the public website enquiry → Website lead flow (validation, de-duplication, no messages sent). The test database is removed afterwards and real data is untouched.

Development helpers (need Chrome installed):

* `npm run qa:site` — loads the website in headless Chrome at desktop/tablet/mobile, checks WebGL, the tour, the estimate example, the new proof/commercial/FAQ sections, and submits a real enquiry end-to-end (then removes the QA lead through the authenticated API). Refreshes `docs/screenshots/site-*.png` + `site-report.json`.
* `node scripts/crm-qa.mjs` — signs in, visits every CRM screen at desktop/tablet/mobile, checks branding, console errors and overflow, and refreshes `docs/screenshots/*.png` + `report.json`.
* `node scripts/ui-smoke.mjs` — drives a real browser through client creation, notification delivery and service completion (needs Chrome on `--remote-debugging-port=9222`).
* `node scripts/cdp-screenshots.mjs` — CDP-based capture alternative for the CRM screens.

> In a restricted/sandboxed terminal, Chrome may refuse to launch (`spawn EPERM`). Run these QA scripts from a normal PowerShell window or grant the terminal full access.

---

## Project structure

```
public/
  site/                 the public 3D website (eneruopc.in)
    index.html          seven chapters, proof/engagement bands, FAQ, enquiry form
    privacy.html        privacy policy (canonical: /privacy)
    css/site.css        design system, layout, responsive, reduced motion, print
    css/legal.css       standalone legal-page styling (no JavaScript)
    js/data.js          capabilities, stack, use cases, process, proof, FAQ, contact
    js/stage.js         Three.js world: seven rooms, geometry, textures, camera
    js/main.js          DOM population, dialogs, estimate example, tour, enquiry form
    vendor/three.min.js Three.js (MIT)
    assets/fonts        Montserrat + Cormorant Garamond (OFL)
  app.html / login.html the CRM shell and sign-in page
  css/ js/ views/       CRM design system and views
server/
  index.js              bootstrap: site at /, CRM at /login and /app
  config.js             env configuration
  db.js                 PostgreSQL pool + transactions
  setup.js              migrations, catalogue, defaults, first admin
  seed-demo.js          realistic sample data for an AI studio
  migrations/           versioned SQL schema
  routes/               auth, clients, services, software, task checklists,
                        purchases, dashboard, usage, notifications, settings,
                        public quotes + website enquiry
  lib/                  auth, validation, settings, leads, quote data,
                        notifications, activity, HTTP helpers, quotation renderer
  providers/            email (SMTP/Resend) and WhatsApp (Cloud/Twilio/link)
scripts/                db start/stop, smoke tests, screenshot + site QA
deploy/                 systemd unit, nginx configs, backup script
docs/                   deployment guides (Ubuntu + general) and screenshots
```

Stack: Node.js 22, Express 4, PostgreSQL 17, vanilla ES modules (no build step), Three.js r150, PDFKit, Nodemailer.

---

## Security notes

* The app binds to your LAN so phones can use it. Use a strong admin password and only run it on a trusted network. For public access put HTTPS in front (Cloudflare Tunnel/nginx) and set `COOKIE_SECURE=true`, `TRUST_PROXY=true`.
* Sessions are HttpOnly cookies with a 7-day sliding lifetime; passwords are scrypt-hashed; logins are rate-limited per IP/account; all SQL is parameterised; the public quote page escapes every field and hides internal costs; CSRF tokens protect all writes.
* The website is public and safe to crawl; the CRM pages are `noindex` and the public quotation page is `noindex` too.
* PostgreSQL requires password authentication for local connections (`.pgdata/pg_hba.conf` uses `scram-sha-256`). The password is in `DATABASE_URL`.
* Don't commit `.env` or `.pgdata` to git (both are ignored). Rotate the admin password before handing the laptop to anyone else.

---

## Known behaviour & limits

* Single-admin design (the `users` table supports a role field for future team accounts, but the UI is built for one owner).
* Quotation links do not currently expire; the validity date is display-only. Deleting the client removes the quote link.
* The quotation is a **quotation**, not a GST tax invoice; it applies a single configurable tax percentage.
* Meta WhatsApp Cloud API requires a verified business and approved templates; Twilio's sandbox is easier for trials. Preview/one-tap mode needs no API approval.
* Amounts are in INR; the interface timezone is Asia/Kolkata.
* Bulk “Mark client completed” archives remaining work without sending per-service completion messages.
* The website's contact form creates a **lead in the CRM** through `POST /api/public/enquiry`. It is a public endpoint, so it is rate-limited (5 per 10 minutes per IP in production), honeypot-protected and de-duplicated; owner alert emails are best-effort and never block the lead. `mailto:` and WhatsApp remain available as fallbacks.

---

## Support checklist for handover

1. Sign in and change the admin password.
2. Update **Settings → Business profile** (name, phone, email, website, address, GSTIN, accent colour).
3. Review **Settings → Quotation** defaults and terms.
4. Review the message templates.
5. Decide on delivery: stay in preview mode (one-tap sending) or configure SMTP/WhatsApp and run a test message from **Settings → Notifications**.
6. Remove sample data from **Settings → Data** before entering real clients.
7. Set `APP_URL` to the public URL (`https://www.eneruopc.in`).
8. Take a first backup and put a weekly backup reminder in place.
9. Review the **privacy policy** at `/privacy` (effective date, retention, providers) and have it checked against your legal obligations before publishing widely; update it whenever practices change.
10. Use `https://www.eneruopc.in/privacy` wherever a privacy policy URL is requested (business listings, WhatsApp Business, email signatures, app stores).
