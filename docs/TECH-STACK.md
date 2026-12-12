# Eneru — Technology Stack (Website + CRM)

> Personal reference: how the Eneru website and CRM are built and hosted.
> **Domain:** www.eneruopc.in · **Repo:** https://github.com/Anudeep28/Eneru_Website
> **Last updated:** 3 December 2026

---

## TL;DR

The website and the CRM are **one custom-built application** — hand-written HTML, CSS and JavaScript served by Node.js, with PostgreSQL behind it.

- No website builder or no-code platform (no WordPress, Wix, Webflow, Shopify).
- No front-end framework (no React, Next.js, Vue, Angular, Svelte).
- No bundler or build step (no Webpack, Vite, Babel, PostCSS).
- No ORM — the CRM talks to PostgreSQL with parameterised SQL.
- The only third-party runtime code is **Three.js** for the 3D website.

---

## Build stack

| Layer | Website (`public/site/`) | CRM (`public/` + `server/`) |
| --- | --- | --- |
| Markup | Hand-written **HTML5** | Hand-written **HTML5** |
| Styling | Hand-written **CSS3** design system — responsive, reduced-motion, print styles | Hand-written **CSS3** design system — responsive, dark sidebar + light workspace |
| Front-end code | **Vanilla JavaScript** (classic scripts, IIFE, no framework) | **Vanilla JavaScript ES modules** (no framework, hash-routed views) |
| 3D / WebGL | **Three.js r160** (vendored, MIT) — procedural geometry, canvas-generated textures | — |
| Backend | Served by the same Express process | **Node.js 22 + Express 4** |
| Database | — | **PostgreSQL** — raw parameterised SQL via `pg`, no ORM |
| Runtime assets | Fonts bundled locally; no image files; inline SVG icons | Inline SVG icons, custom favicon |

### Front end — website

- Seven scroll chapters driven by `IntersectionObserver`, with a fixed full-screen WebGL canvas behind the content.
- The 3D world is entirely **procedural**: geometry, particle systems, canvas textures — no image files, no model loaders, no post-processing.
- Handles no-WebGL, JavaScript-off and reduced-motion gracefully; all content exists in the DOM.
- **No CDN, no external font or API requests at runtime** — everything is served from the app itself.

### Front end — CRM

- Single-page shell (`public/app.html`) with hash routes (`#/dashboard`, `#/clients`, `#/usage`, …).
- Views are plain ES modules in `public/js/views/`; shared UI helpers in `public/js/ui.js`; API client in `public/js/api.js`.
- Includes a print-ready public quotation page and PDF output.

### Back end

- **Node.js 22** (declared `node >= 20`), **Express 4**.
- One process serves the public site at `/`, the privacy policy at `/privacy`, the CRM at `/login` and `/app`, the public quotation links at `/q/<token>`, the website enquiry endpoint at `/api/public/enquiry`, and the JSON API at `/api/*`.
- **PostgreSQL** access through `pg` with parameterised queries and transactions.
- Validation with **zod**; configuration from `.env` via **dotenv**.
- Quotation PDFs generated server-side with **PDFKit**.
- Email through **Nodemailer** (SMTP or Resend); WhatsApp through the Meta Cloud API, Twilio, or preview/one-tap links.
- Security: scrypt password hashing, database-backed sessions, CSRF double-submit tokens, rate limiting, strict security headers (CSP included), `noindex` on private pages.

### Third-party runtime code

| Library | Version | Used for |
| --- | --- | --- |
| Three.js | r160 (legacy global build, vendored) | 3D website |
| Express | 4.22.3 | HTTP server |
| pg | 8.23.1 | PostgreSQL client |
| zod | 3.25.76 | Request validation |
| PDFKit | 0.15.2 | Quotation PDFs |
| Nodemailer | 6.10.1 | Email delivery |
| dotenv | 16.6.1 | `.env` configuration |
| Playwright (`playwright-core`) | 1.65.1 (dev only) | Browser QA, screenshots, UI tests |

Fonts: **Montserrat** and **Cormorant Garamond** (SIL Open Font License), bundled in `public/site/assets/fonts/`.

---

## Hosting & platforms

| Piece | Platform |
| --- | --- |
| Production server | **Ubuntu**, app at `/opt/eneru-crm`, supervised by **systemd** (`eneru-crm.service`, user `eneru`) |
| Database (live) | **PostgreSQL 18** in **Docker** (`eneru-postgres`, volume `eneru-pgdata`, bound to `127.0.0.1:5435`) |
| Edge / TLS / ingress | **Cloudflare** — DNS, edge TLS, and a **Cloudflare Tunnel** forwarding to `http://127.0.0.1:3100` |
| Domain | `www.eneruopc.in` (apex redirects to www) |
| Source control | **Git + GitHub** — `Anudeep28/Eneru_Website` |
| Local development | **Windows**, project-local **PostgreSQL 17.4** cluster on port **5435**, **Node.js 22**, **npm** |
| QA / automation | **Playwright** driving headless **Chrome** — custom scripts for site QA, CRM QA, screenshots and API smoke tests |

No nginx and no inbound 80/443 on the live host: TLS terminates at Cloudflare and traffic arrives through the tunnel on `127.0.0.1:3100`. (nginx configs are kept in `deploy/` only for a VPS-style fallback.)

---

## Architecture at a glance

```text
Internet
   │  HTTPS
   ▼
Cloudflare edge (TLS, DNS)
   │  Cloudflare Tunnel
   ▼
http://127.0.0.1:3100
   │
   ▼
Node.js / Express  (systemd service "eneru-crm", user "eneru", /opt/eneru-crm)
   │
   ▼
PostgreSQL 18  (Docker "eneru-postgres", 127.0.0.1:5435, volume eneru-pgdata)
```

Local development is the same shape, but with Node started via `npm start` and a local PostgreSQL 17 cluster in `.pgdata` (also port 5435).

---

## Directory map

| Path | Contents |
| --- | --- |
| `public/site/` | Public 3D website — `index.html`, `css/site.css`, `js/data.js`, `js/stage.js`, `js/main.js`, vendored Three.js, fonts |
| `public/` | CRM front end — `app.html`, `login.html`, `css/`, `js/` and `js/views/` |
| `server/` | Express app, routes, libraries (auth, validation, notifications, quotation renderer), migrations, demo seed |
| `deploy/` | systemd unit, nginx configs (fallback), deployment/preflight scripts, backup scripts |
| `scripts/` | Database start/stop, API smoke test, site/CRM browser QA, screenshot capture |
| `docs/` | Deployment guides and screenshots |
| `tests` | The smoke test is `scripts/smoke-test.mjs` (run with `npm test`) |

---

## What is deliberately NOT used

- **No CMS or site builder** — the website is code, not content-managed.
- **No front-end framework** — no React, Next.js, Remix, Nuxt, Vue, Angular or Svelte.
- **No TypeScript** — plain JavaScript on both front end and server.
- **No bundler / transpiler** — no Webpack, Vite, Rollup, Babel or PostCSS; the browser loads the files as written.
- **No CSS framework** — no Tailwind, Bootstrap or Material UI; the design system is hand-written.
- **No jQuery or utility library.**
- **No ORM** — SQL is written by hand and parameterised.
- **No external CDN, font host or analytics script** at runtime.
- **No AI/LLM API calls in the application runtime** — the website and CRM are conventional software. The 3D scenes are procedural Three.js geometry, not AI-generated. (AI is what Eneru sells to clients, not how this app runs.)

---

## Why this stack was chosen

1. **Zero build step** — deploy is "copy files, restart the service"; no compile stage to break.
2. **Longevity** — hand-written HTML/CSS/JS and SQL stay readable and upgradable without chasing framework churn.
3. **One process, one domain** — the site and CRM share a server, so there is no separate static host to keep in sync, and the Login button is simply a route.
4. **Performance** — no framework payload, no CDN dependency; the entire site is a few hundred KB plus Three.js.
5. **Control over the 3D** — the world is built procedurally in one file, so it can be tuned without an asset pipeline.
6. **Portable** — standard Node + PostgreSQL means it can move from the laptop to any VPS, container host, or PaaS later.

---

## Optional integrations (configured, not required)

| Integration | Modes | Default |
| --- | --- | --- |
| Email delivery | `console` (preview only), SMTP, Resend | `console` — messages stored in the CRM, one-tap `mailto:` link |
| WhatsApp delivery | `link` (preview + `wa.me` link), Meta Cloud API, Twilio | `link` — one-tap send, no API approval needed |

Config lives in `.env`; provider credentials are never committed to git.

---

## Key versions

- Node.js **22.20.0** on the development machine (engines: `>=20`)
- npm **10.9.3**
- PostgreSQL **17.4** (local development) · **18-alpine** (Docker, live)
- Three.js **r160** (vendored)
- Express **4.22.3**, pg **8.23.1**, zod **3.25.76**, PDFKit **0.15.2**, Nodemailer **6.10.1**, dotenv **16.6.1**
- Playwright (`playwright-core`) **1.65.1** (dev)
- Git **2.39.1**

---

## Related project notes

- `README.md` — how to run the app, website chapters, CRM features, testing.
- `docs/DEPLOYMENT.md` — local/network/Cloudflare/operations guide.
- `docs/DEPLOYMENT-UBUNTU.md` — long-form VPS/nginx walkthrough (alternative to the current Cloudflare Tunnel setup).
- `deploy/README.md` — the actual live-server architecture and scripts.
