# Bal Vikas Public School (BVPS), Kalayat

[![Website](https://img.shields.io/badge/Live%20Website-bvps--school.vercel.app-111C2E)](https://bvps-school.vercel.app)
[![HBSE/BSEH](https://img.shields.io/badge/Board-BSEH%20%7C%20HBSE-blue)](https://bseh.org.in)

Bal Vikas Public School, Railway Road, Kalayat, Kaithal, Haryana — a co-educational school affiliated to Board of School Education Haryana (BSEH/HBSE), established in 2004. Classes 1 to 12.

## Visit Website
- Production: https://bvps-school.vercel.app
- School Code: 11498 | Establishment: 2004

## Quick Links
- [Home](https://bvps-school.vercel.app/) — Hero, achievements, gallery
- [About](https://bvps-school.vercel.app/about) — History, vision, mission, infrastructure
- [Academics](https://bvps-school.vercel.app/academics) — Curriculum, teaching, streams
- [Streams](https://bvps-school.vercel.app/streams) — Medical, Non-Medical, Commerce
- [Admissions](https://bvps-school.vercel.app/admissions) — Criteria, documents, process
- [Fee Structure](https://bvps-school.vercel.app/fee-structure) — Classes 1–12 (2026–27)
- [Facilities](https://bvps-school.vercel.app/facilities) — Smart classrooms, library, labs, playground
- [Gallery](https://bvps-school.vercel.app/gallery) — Campus, events, achievements
- [Results](https://bvps-school.vercel.app/results) — Academic & sports excellence
- [Blog](https://bvps-school.vercel.app/blog) — School news & updates
- [Contact](https://bvps-school.vercel.app/contact) — Map, phone, email
- [Principal Message](https://bvps-school.vercel.app/principal-message) — Write to Principal
- [Privacy Policy](https://bvps-school.vercel.app/privacy-policy) — Data & privacy practices

## Tech Stack
- Frontend: React + TypeScript + Vite + Tailwind CSS
- Backend: Express (Node.js) — API for forms, fees, blog, content
- DB: Supabase PostgreSQL + Drizzle ORM (SSL via `lib/db/src/ssl.ts`)
- Hosting: Vercel (frontend + `/api/*` proxy), Render (API)
- Voice assistant: browser Web Speech API + built-in school knowledge base (no external AI API)

## Public Assets
| Image | Path | Purpose |
|---|---|---|
| School logo (WebP) | `/assets/school-logo-kalayat-Blj0DkE6.webp` (hashed) / `/school-logo.webp` (public) | Navbar/footer logo |
| School logo (PNG) | `/school-logo.png` | Fallback |
| OG image (1200×630) | `/og-bvps.jpg` | Social previews (WhatsApp/Facebook/LinkedIn/X) |
| Favicon SVG/PNG | `/favicon.svg`, `/favicon-192.png`, `/favicon-512.png` | Browser icons |
| Apple Touch Icon | `/apple-touch-icon.png` | iOS homescreen |
| Web App Manifest | `/manifest.webmanifest` | PWA |

All public images: see `artifacts/bvps-website/public/` folder.

## Forms & Notifications
- Contact, Admission, Feedback, Principal Message
- Email: Resend (primary), FormSubmit.co (fallback) → `jaatlakshya496@gmail.com`
- WhatsApp: CallMeBot (if configured) → `+91 9671772205`

## Admin
- Production me `/admin` aur `/admin/*` bina valid `__Host-bvps_admin_session` cookie ke Vercel edge par **404** dete hain; site par koi visible admin link/hint nahi hai.
- **Hidden owner access:** footer ke **Sitemap** column me ek bahut faint chhota lock icon hai. Us par tap karke owner passcode daalne par `POST /api/admin/passcode-login` server-side scrypt hash verify karta hai, HttpOnly session cookie deta hai, aur admin portal khul jaata hai. Passcode plaintext repo me nahi — sirf `owner-passcode.ts` me scrypt hash (optional override: `ADMIN_PASSCODE_HASH` env).
- Optional owner GitHub login (jab OAuth env set ho): start URL `https://bvps-school.vercel.app/api/admin/github/start`; callback URL `https://bvps-school.vercel.app/api/admin/github/callback`; Render env `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `ADMIN_GITHUB_LOGINS` (default `jaatlakshya496-jpg`), `PUBLIC_SITE_ORIGIN=https://bvps-school.vercel.app`.
- Local/dev me email/password + optional TOTP 2FA (`ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_TOTP_SECRET`) fallback hai; `NODE_ENV=production` me email/password endpoints 404 dete hain (passcode-login production me bhi chalta hai).
- `ADMIN_SESSION_SECRET` (32+ random chars) Render par set hona zaroori hai — iske bina passcode login 503 dega.

## SEO
- Per-route prerender + sitemap.xml + robots.txt
- Structured data (School + BreadcrumbList)
- Open Graph + Twitter Cards
- Canonical URLs per page
- Crawlable static shell per page (`src/lib/prerender-shells.json` → `scripts/prerender-seo.mjs`)

## Architecture
- Monorepo: `artifacts/api-server` (Express + TS API), `artifacts/bvps-website` (Vite + React + Tailwind), `lib/db` (Drizzle + Postgres), `lib/api-zod` (zod schemas).
- Frontend calls backend via `/api/*`; Vercel rewrites them to the Render API. `/admin` and `/admin/*` rewrites are conditional on the admin session cookie, isliye bina session ke Vercel 404 deta hai.
- DB schema/migrations: `lib/db/drizzle`.

## Environment Variables

### Backend (`artifacts/api-server` — Render, private env only)
| Key | Purpose | Example / note |
|---|---|---|
| `NODE_ENV` | production | `production` |
| `PORT` | listen port | `10000` |
| `DATABASE_URL` | Supabase Postgres connection string | `postgres://…` (private) |
| `SUPABASE_DB_URL` | optional alias (agar `DATABASE_URL` set na ho) | `postgres://…` (private) |
| `DATABASE_SSL` | TLS on/off (`supabase` host par auto-on) | `true` in production |
| `ADMIN_SESSION_SECRET` | session signing secret | 32+ random chars (required for admin login) |
| `ADMIN_PASSCODE_HASH` | optional override for sitemap owner-passcode hash (`scrypt$salt$hash`) | embed hash use hota hai agar set na ho |
| `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET` | owner-only GitHub login (production admin) | GitHub OAuth App |
| `ADMIN_GITHUB_LOGINS` | allowed GitHub usernames | `jaatlakshya496-jpg` (default) |
| `PUBLIC_SITE_ORIGIN` | OAuth redirect origin | `https://bvps-school.vercel.app` |
| `GITHUB_OAUTH_CALLBACK_URL` | optional callback override | default `PUBLIC_SITE_ORIGIN + /api/admin/github/callback` |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | dev/local email+password fallback only (prod me 404) | private |
| `ADMIN_SECRET` | dev fee passcode unlock only (prod me 404) | private |
| `ADMIN_TOTP_SECRET` | optional 2FA for dev/local login | base32 secret |
| `ADMIN_TOTP_RECOVERY_CODE` | optional 2FA emergency code | 12+ random chars |
| `CORS_ORIGINS` | allowed origins (comma list) | `https://bvps-school.vercel.app` |
| `NOTIFY_EMAIL` | owner email (notify) | owner Gmail |
| `NOTIFY_WHATSAPP` | owner WhatsApp (callmebot) | `+91…` |
| `RESEND_API_KEY` | email (primary) | key |
| `CALLMEBOT_APIKEY` | WhatsApp alerts | key |
| `SITE_ORIGIN` | public site origin | `https://bvps-school.vercel.app` |
| `GMAIL_USER` / `GMAIL_APP_PASSWORD` | legacy notify | not used for primary now |

### Frontend (`artifacts/bvps-website` — Vercel build env)
| Key | Purpose |
|---|---|
| `VITE_API_BASE_URL` | Backend base URL (default `https://bvps-school-1.onrender.com`) |

Secrets: `.env.example` me empty placeholders hain; real values sirf private hosting env me.

## Development
```bash
npm install
npm run dev
npm run build
npm run lint
```

## Deploy
- Frontend: Vercel (`bvps-school`) — build `npm run build`, output `dist`, rewrites `/api/*` → Render.
- Backend: Render (`bvps-api`) — build `npm install && npm run build --workspace=@workspace/api-server`, migrate (startup par retry ke saath bhi chalti hai), start `cd artifacts/api-server && node --enable-source-maps ./dist/index.mjs`.
- Health: `https://bvps-school-1.onrender.com/health` (cron/uptime monitor ke liye).

## Contact
Bal Vikas Public School
Railway Road, Kalayat (Kaithal), Haryana – 136117, India
Phone: +91 98125 50200 | +91 96717 72205
Email: info@bvpskalayat.edu.in
Website: https://bvps-school.vercel.app
