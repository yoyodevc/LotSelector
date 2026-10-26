# Lot Selector

Explore a subdivided property in 3D on a terrain model, click a lot to select it, read its details, preview the house models that fit and send a reservation or inquiry. Staff manage everything from `/admin`.

Stack: React 18 + Vite + TypeScript, React Three Fiber + drei, Zustand; Express + Prisma; MariaDB 10.4 (XAMPP).

Teaching the database side? See [docs/DATABASE.md](docs/DATABASE.md) (ERD, data dictionary, normalization notes, example queries, exercises), [docs/schema.sql](docs/schema.sql) and [docs/sample-data.sql](docs/sample-data.sql).

## Requirements

- Node.js 20+
- XAMPP with MariaDB at `C:\xampp`, and an empty database named `lot_selector` (utf8mb4)

## First-time setup

1. Open the **XAMPP Control Panel** and click **Start** next to **MySQL**. It must be running every time you use the app (it does not always survive a reboot).
2. Create the database if it does not exist (phpMyAdmin at http://localhost/phpmyadmin, or):
   ```
   C:\xampp\mysql\bin\mysql.exe -u root -e "CREATE DATABASE IF NOT EXISTS lot_selector CHARACTER SET utf8mb4"
   ```
3. Check `apps/api/.env` (copy from `apps/api/.env.example` if missing). It is git-ignored:
   ```
   DATABASE_URL="mysql://root@127.0.0.1:3306/lot_selector"
   JWT_SECRET="change-me-dev-secret"
   PORT=4000
   WEB_ORIGIN="http://localhost:5173"
   ```
4. From the repo root, install, create the tables and load seed data:
   ```
   npm run setup
   ```
   This seeds a demo subdivision (Sunrise Hills: 28 lots along a curving avenue and a cul-de-sac, a park, roads), 3 demo house models (generated GLB files in `uploads/`), sample inquiries, an admin user and a staff user.

## Run in development (two terminals)

```
npm run api     # API on http://localhost:4000
npm run web     # site on http://localhost:5173
```

Open http://localhost:5173. Staff area: http://localhost:5173/admin

**Logins:** admin `admin@lots.local` / `admin123`, staff `staff@lots.local` / `staff1234`. These are demo accounts: change them (Users tab) before real use.

To reset all data to the seed: `npm run seed -w apps/api` (wipes everything, including inquiries, users and the audit log).

## Run in production (one process)

```
npm run build   # builds apps/web/dist
npm start       # API serves the built site and the API on one port
```

Set these environment variables for the `start` process (shell or `apps/api/.env`):

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | MariaDB/MySQL connection string. Use a dedicated DB user, not root without a password |
| `JWT_SECRET` | Random string, at least 32 characters. The server refuses to start in production with a weak or default value. Example: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `PORT` | Port to listen on (default 4000) |
| `HTTPS` | Set `true` when served over https: enables HSTS, secure cookies and upgrade-insecure-requests |
| `TRUST_PROXY` | Number of reverse proxies in front (for example `1` behind nginx) so rate limiting sees real client IPs |
| `WEB_ORIGIN` | Allowed CORS origin when the web app is hosted separately (not needed on a single port) |
| `LOGIN_RATE_LIMIT` | Login attempts per 15 minutes per IP (default 20) |

Production checklist:
1. Put it behind https (nginx, Caddy, IIS reverse proxy) and set `HTTPS=true`.
2. Set a strong `JWT_SECRET` and a dedicated database user.
3. Create your own admin in the Users tab, then delete the demo accounts. Do not run `seed` on a live database.
4. Back up the database and the `uploads/` folder.
5. Monitor `GET /api/health` (returns 503 when the database is down).

Built in: security headers and a content security policy (helmet), gzip, login rate limit, public-form rate limit, input validation, uploaded files checked by type and by GLB signature, errors that do not leak internals, graceful shutdown, request logging, audit log of staff changes.

## Using it

- Orbit with left drag / one finger, pan with right drag / two fingers, zoom with wheel / pinch.
- Click a lot to select it. The camera flies to it and the URL becomes `?lot=<id>` (shareable). Click empty ground or the close button to deselect.
- Filters (status, price, area) fade non-matching lots. Search by lot number; Enter selects the first match.
- In the side panel, "Place on lot" shows a house model on the lot; "View 3D" opens a rotating viewer; "Reserve or inquire" sends a request.
- The site sits on a terrain slab (hills, soil layers, roads, trees, neighbouring buildings) generated in code, so no extra files are needed.
- Admin tabs: **Dashboard**, **Lots** (create, edit, delete, draw the lot shape on a map or edit points as text, quick status), **Inquiries** (approve a reservation to mark the lot reserved), **House models** (GLB and thumbnail upload; link models to lots by editing a lot), **Projects** (several subdivisions; the public site shows a picker when there is more than one), **Users**, **Audit log**.
- Roles: `staff` can edit lots, change status, manage models and handle inquiries. `admin` can also delete lots and models, manage projects and users and view the audit log.

## Tests and checks

```
npm test            # smoke tests against a running, seeded API
npm run typecheck   # TypeScript for API and web, plus a production build of the web app
```

## Notes

- Lot polygons are stored as JSON text in `lots.polygon` and parsed by the API (safer on MariaDB 10.4 than Prisma `Json`). The site is centered near the origin; 1 unit = 1 meter.
- The schema is applied with `prisma db push` (no migration files), which avoids needing a shadow database in XAMPP.
- Uploads are saved to `uploads/` and served at `/uploads/...`. Max 50 MB per GLB.
- Prices are shown in pesos (₱). Change `formatPrice` in `apps/web/src/api/index.ts` for another currency.
- `projects.site_model_url` exists for a future custom site GLB; the viewer does not use it yet.
