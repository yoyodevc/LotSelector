# Deploying to Netlify (no MySQL)

Netlify hosts static files and short serverless functions. It cannot run the Express server in `apps/api`, it has no MySQL, and its disk is read-only, so the normal setup cannot run there.

This branch (`netlify-static`) skips all of that. The browser runs a small stand-in for the API (`apps/web/src/api/demo.ts`). It starts from `apps/web/public/demo/seed.json` and the demo house models in `apps/web/public/uploads/`.

## Deploy

1. Push this branch to GitHub.
2. In Netlify: Add new site, Import from Git, pick the repo and the `netlify-static` branch.
3. Leave the build settings alone. `netlify.toml` sets the build command, the publish folder and `VITE_DEMO=true`.

## What works

- The whole public site: landing page, 3D map, filters, lot details, house preview, inquiry form.
- The whole admin: sign in with `admin@lots.local` / `admin123` (or `staff@lots.local` / `staff1234`), edit lots, models, inquiries, users.

## What to know

- Every change is saved in that visitor's own browser (localStorage). Other visitors do not see it, and clearing site data resets it. A real inquiry from a buyer will NOT reach you.
- Uploaded .glb files over 3 MB are not kept after the tab closes.
- Logins are plain demo logins, not secure. Do not put real data in.

For a real launch you need a hosted database and API (for example Netlify Functions with Neon Postgres, or Railway/Render with MySQL). `main` keeps the Express and MySQL version.

## Local

- Run demo mode: `VITE_DEMO=true npm run web`
- Rebuild the demo data after changing the layout: `npm run demo:export`
- Normal MySQL mode: `npm run web` without the variable.
