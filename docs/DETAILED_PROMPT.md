# Lot Selector: detailed build prompt (v2)

Status: draft for your review. Nothing in this file has been built yet. Section 14 lists the decisions I need from you; each has a default so work can start if you just say "go".

---

## 1. Why a v2

The current build works (3D lots, selection, filters, admin, inquiries) but it looks like a generic template and the 3D scene is a toy. Specific problems:

- The scene is a flat green plane with scattered white boxes and cones. There is no sense of a real place, no materials, no lighting depth, no scale cues.
- The UI is stock dark panels with default spacing, emoji-free but still anonymous: no identity, no hierarchy, no considered typography.
- Lots are flat colored rectangles with identical geometry. Real subdivisions have irregular lots, setbacks, roads with curves, easements, amenities.
- House models are 2-box placeholders.
- The "terrain" has no relation to real data.

The v2 goal: a product that a developer's sales team could put in front of a buyer. It should feel like a real estate visualization (think Matterport / Estate planner / Unreal-style city viewers), not a CRUD demo with a canvas.

## 2. Reference

The screenshot you sent is a city scene editor: a square terrain slab cut from the ground, with a dense city of white massing buildings (soft shadows, black silhouette outline), road network, water, green areas, and layer groups in an object tree (Terrain, City > Buildings, Roads, Water, Green, Satellite, Ground). Left side: scene list, layers, object tree. Right side: inspector (location, rotation). Bottom: shortcut hints.

What to take from it:

| Reference trait | What we do |
|---|---|
| Slab with a clean cut edge and visible ground layers | Terrain mesh built from a real heightmap, with a thick base and a crisp edge. Optional soft shadow under the slab |
| White "massing model" buildings with black outline | Neighbouring context buildings rendered as clean white volumes with an edge outline pass. Our lots and the selected house are the only colored things, so they stand out |
| Layers: Buildings, Roads, Water, Green, Satellite, Ground | Same layer set, with visibility toggles in the viewer ("Display" menu) and per-layer upload/replace in admin |
| Satellite texture on the ground | Ground can show a satellite/aerial texture draped on the terrain, or a clean neutral material. Toggle |
| Object tree + inspector | Admin "Scene" screen with the same mental model: tree of layers and objects, inspector for the selected object |
| Warm neutral sky/horizon | Neutral HDRI-style lighting, no saturated sky |

Do not copy the editor's dark chrome blindly. The public viewer should feel like a premium property site; the admin can be editor-like.

## 3. Quality bar: "not AI slop"

A checklist the result is judged against. Reject the build if any of these are true:

1. Default component look: unstyled-looking cards, the same rounded-rectangle-with-shadow on everything, gradient logo tile, pill chips everywhere.
2. Generic copy ("Explore a subdivided property in 3D"). Copy must be specific, short and written for buyers.
3. Inconsistent spacing, more than 2 typefaces, more than 1 accent color, text smaller than 12px, contrast below WCAG AA.
4. Random scatter instead of designed layout: trees on a grid with noise, buildings as random boxes. Context must be authored: real footprints, real road alignment, real vegetation zones.
5. Anything that is faked and presented as real (fake buyer names in production, lorem text, placeholder stats). Demo data must be labelled "Demo" in the UI.
6. Motion for its own sake. Every animation has a purpose (focus, state change) and respects `prefers-reduced-motion`.
7. No empty, loading, error, offline and no-WebGL states.
8. Screens that were never looked at. Every phase ends with screenshots reviewed at desktop (1440x900), tablet (834x1112) and phone (390x844) widths.

## 4. Art direction

- Tone: calm, architectural, trustworthy. Think developer brochure: lots of white space, one confident accent, precise type.
- Type: one variable sans for UI (Inter or Geist) and tabular figures for prices/areas. Headline weight 600, body 400/450. Scale: 12, 14, 16, 20, 28, 40.
- Color: neutral grays (warm-leaning), one accent (deep teal or ink blue, pick one in section 14). Status colors are fixed and colorblind-safe: Available (green), Reserved (amber), Sold (slate gray), each also distinguished by pattern or icon in the legend and tooltip, not color alone.
- Surfaces: flat panels with 1px borders, almost no shadows. Glass blur only on overlays above the 3D canvas.
- Iconography: one icon set (Lucide), 1.5px stroke, no emoji.
- Brand: a simple wordmark for the developer/project, set in the config (name, logo SVG, accent color). No generic logo tile.
- Light theme by default for the public site; admin can follow system theme. Both themes designed, not inverted.

## 5. 3D scene specification

### 5.1 Terrain
- Source: heightmap raster (16-bit PNG or GeoTIFF converted to PNG) uploaded in admin, or generated from open elevation tiles (Terrarium/SRTM) for given lat/lon and size. If none provided, generate gentle authored terrain: flat build pad under the lots with graded embankments, not random noise.
- Mesh: adaptive grid (at least 256 x 256 near the site, coarser at the edges), normals from the heightmap, vertex heights match `lots.elevation` under each lot (lots sit on the pad; embankments blend into natural terrain).
- Slab: the terrain is cropped to a rectangle or the site boundary polygon, with a solid side wall showing 3 to 4 ground layers (topsoil, subsoil, rock) and a flat base. Optional soft contact shadow below.
- Ground material: PBR grass/soil triplanar with macro variation, plus optional satellite texture overlay (toggle). No flat vertex colors.

### 5.2 Site layers (each toggleable)
| Layer | Source | Rendering |
|---|---|---|
| Roads | Polylines with width and type (arterial, local, path), drawn in admin or imported from OSM | Extruded ribbons on the terrain, asphalt PBR, lane markings and curbs, sidewalks, curved intersections. No hand-placed boxes |
| Lots | Polygons in DB | Thin tiles with rounded corner option, slight setback outline, number label rendered as a flat decal on the lot, status color or pattern |
| Amenities | Polygons with type (park, plaza, clubhouse, pool, school) | Green park material with paths, simple authored low-poly props, labels |
| Water | Polygons/polylines | Flat reflective water with animated normal map, shoreline fade |
| Green | Tree zones (polygons) and individual trees | Instanced low-poly trees, species mix by zone, planted along roads with spacing rules, not random scatter. Wind sway in the vertex shader (subtle) |
| Context buildings | OSM footprints with heights, or uploaded GLB | White massing volumes with black edge outline, sun shadows |
| Satellite | Uploaded raster with world bounds | Draped on terrain, toggle |

### 5.3 Lighting and rendering
- Directional sun with soft cascaded shadows limited to the area of interest; hemisphere fill; environment map for reflections (local HDRI file, not fetched from a CDN).
- Post-processing: SSAO, outline pass for selected/hovered lot and context buildings, tone mapping (ACES), subtle bloom only on the selected lot glow, FXAA/SMAA. All togglable in a "Graphics: Low / Medium / High" setting that is chosen automatically from device capability and can be overridden.
- Time of day slider (morning, noon, golden hour) that moves the sun. Optional, behind the Display menu.
- Performance budget: 60 fps desktop and 30+ fps mid-range phone with 300 lots; initial scene under 3 MB gzipped assets; draw calls under 300; compressed textures (KTX2) and Draco/meshopt compressed GLBs.

### 5.4 Lots
- Real lot data: irregular polygons, corner lots, cul-de-sacs, frontage direction (which edge faces the road). Seed data must come from a designed subdivision plan, not a perfect grid. Provide a seed generator that lays out blocks along actual curved roads.
- States: default, hover (raise 0.15 m, outline, tooltip with lot number, area, price), selected (raise 0.6 m, glow, thick outline, dimension lines showing frontage and depth in meters), filtered-out (desaturate + fade, not clickable), reserved/sold (pattern or icon overlay).
- A lot with a house model placed shows the house at correct scale, rotated to face the road, with a ground shadow. The house footprint must fit the lot minus setbacks; show a warning if it does not.

### 5.5 Camera
- Orbit with polar clamp (no under-ground view), damped. Double-click or tap a lot to focus. Preset views: Overview, Top (plan), Street level at the selected lot. Smooth, interruptible fly-to using a spring, not a linear lerp.
- Mini-map (plan view) with a viewport indicator. Compass/north arrow.
- Touch: one finger orbit, two finger pan/zoom, tap to select, long-press for context actions. Large 44px tap targets in the UI.

## 6. Public viewer UX

Layout (desktop): full-bleed canvas. Left: collapsible "Find a lot" panel (search, filters with sliders and live counts, saved shortlist). Right: lot detail drawer. Bottom center: view presets and Display menu. Top: slim brand bar with project name and contact button.

Layout (phone): canvas with a bottom sheet (peek / half / full) for filters and lot details. No overlay covering more than 50% of the screen while navigating.

Features:
1. Lot detail drawer: lot number, block, status, area, frontage x depth, price, price per sqm, orientation, notes, payment estimate calculator (down payment %, years, rate: shows a monthly amortization, clearly labelled as an estimate), house models that fit, and actions: Reserve, Ask a question, Share link, Add to shortlist, Compare.
2. Compare view: up to 3 lots side by side (table) with mini 3D thumbnails.
3. House model viewer: gallery with 3D orbit, floor plans (image upload per model), specs, and a "Place on this lot" toggle.
4. Reserve/inquiry flow: 3 short steps (contact, preferred contact time, review), validation, confirmation page with reference number, e-mail confirmation (SMTP configurable; console transport in dev).
5. Search by lot number with autocomplete. Filters: status, price range slider, area range slider, block, corner lots, house model. Active filter chips with clear-all.
6. Shareable URLs for lot, camera preset, and filters.
7. Accessibility: full keyboard path to select a lot via a list view (the 3D scene is not the only way in); a "List" tab with a sortable table of lots that stays in sync with the 3D selection; ARIA live announcements for selection; focus management in drawers/modals.
8. States: skeletons, empty results ("No lots match, widen the price range"), offline banner, WebGL unsupported fallback (2D plan view built from the same polygons in SVG), error boundaries.
9. i18n-ready (English first; strings in a catalog). Currency and units configurable (PHP default, sqm).

## 7. Admin UX

Editor-style where it helps, plain tables elsewhere.

- Dashboard: sales funnel (inquiries, reservations, sold) over time, availability by block, revenue, recent activity. Charts must be real charts with axes and tooltips, not decorative.
- Scene editor: top-down 2D canvas over the satellite image or plan background. Tools: select, draw lot polygon, draw road polyline (width, type), draw amenity polygon, draw tree zone, measure, snap to vertices/edges/grid, undo/redo, multi-select, align, split a lot by a line, merge lots, subdivide a block into N lots, auto-number. Inspector panel for the selected object. Layer tree with visibility/lock. Autosave drafts with a publish button (draft vs published scene).
- Asset library: upload and validate GLB (size, polycount, bounds, textures), generate thumbnail automatically from a render, set default scale and orientation, link to lots in bulk.
- Terrain tools: upload heightmap or fetch tiles for coordinates, set the flat pad, preview.
- Lots table: inline edit, bulk status change, CSV import/export, filters, saved views.
- Inquiries: pipeline view (New, Contacted, Approved, Closed), assignment to a staff member, notes, e-mail from the app, SLA indicator.
- Users, roles with a permission matrix (view, edit lots, approve reservations, manage assets, manage users), password reset by e-mail, optional TOTP 2FA.
- Audit log with filters, diff view of before/after values, and CSV export.
- Settings: brand name, logo, accent, currency, units, contact info, legal text, e-mail templates.

## 8. Data model changes

Keep existing tables. Add (Prisma, MariaDB 10.4 compatible; polygons and polylines stored as JSON text):

- `roads` (id, project_id, name, type enum, width_m, points JSON, curve_radius nullable)
- `amenities` (id, project_id, type enum, name, polygon JSON, notes)
- `tree_zones` (id, project_id, polygon JSON, density, species_mix JSON)
- `site_assets` (id, project_id, kind enum: heightmap, satellite, context_glb, hdri, id, url, bounds JSON, meta JSON)
- `scene_versions` (id, project_id, status draft/published, created_by, created_at, snapshot JSON) for draft/publish and rollback
- `lots`: add `frontage_m`, `depth_m`, `facing_deg`, `corner` boolean, `setbacks` JSON, `label_anchor` JSON
- `house_models`: add `floorplan_url`, `footprint` JSON (w, d), `default_scale`, `default_rotation`, `glb_size_bytes`, `polycount`
- `inquiries`: add `reference_code`, `assigned_to`, `notes`, `contacted_at`, `preferred_time`
- `payments_plans` (optional): standard financing presets per project
- Proper migrations (`prisma migrate`) and a documented shadow database setup for XAMPP; money fields change to `DECIMAL(12,2)`.

## 9. API

REST, JSON, consistent error shape `{ error, code, details }`, request validation with Zod on every route, pagination and sorting on list endpoints, ETag/If-None-Match on the public project payload, and an OpenAPI document served at `/api/docs`. Public endpoints cached for 60 seconds. Rate limits per route group. Uploads streamed with size/type/signature checks and antivirus hook point. Background jobs (thumbnail generation, e-mail) via a simple in-process queue with retry.

## 10. Engineering requirements

- TypeScript strict on both apps; shared types package for API contracts.
- Tests: unit (Vitest) for geometry, filters, pricing; API integration tests with a test database; Playwright end-to-end for: browse and select a lot, filter, reserve, admin login, draw a lot, approve a reservation; visual regression screenshots at 3 viewport sizes for key screens.
- Lint and format (ESLint, Prettier), pre-commit hook, GitHub Actions CI (typecheck, lint, tests, build), Dependabot.
- Security: OWASP top 10 review, CSRF protection for cookie auth (double submit token or SameSite strict + origin check), helmet CSP with nonces, password policy and lockout, secrets only from env, upload quarantine directory, dependency audit in CI.
- Observability: structured logs (pino) with request ids, error tracking hook (Sentry-compatible), `/api/health` and `/api/ready`.
- Deploy: Dockerfile and docker-compose for API + MariaDB (optional; XAMPP path stays supported), nginx example, backup script for DB and uploads, `.env.example` for every variable, README runbook.
- Docs: architecture overview, ERD (Mermaid), data dictionary, API reference, admin manual with screenshots, and a short class guide (kept from v1: `docs/DATABASE.md`).

## 11. Assets and licensing

No asset goes in without a recorded source and license in `ASSETS.md`.

- Terrain: Terrarium/SRTM tiles (public domain / CC) or the user's own survey.
- Context buildings and roads: OpenStreetMap via Overpass (ODbL, attribution shown in the UI footer) or the user's CAD/GIS export.
- Textures: Poly Haven / ambientCG (CC0), compressed to KTX2.
- Trees and props: authored low-poly set (Blender) or CC0 packs (Kenney, Quaternius).
- House models: replace the 2-box placeholders with at least 3 properly modeled houses (walls, roof, windows, doors, porch, materials) as optimized GLB; if none are supplied, commission or source CC0 models and say so in `ASSETS.md`.
- Fonts bundled locally (no runtime CDN); HDRI bundled locally.

## 12. Process and acceptance

Work in phases. Each phase ends with a demo build, screenshots at the three viewport sizes, and a short written note of what changed. I do not start the next phase until you approve the screenshots.

| Phase | Output | You approve |
|---|---|---|
| 0. Discovery | Decisions in section 14 resolved, site data collected, art direction board (type, color, 3 reference screenshots) | Art direction |
| 1. Scene foundation | Terrain slab, roads, context layer, lighting, post-processing, Graphics levels, layer toggles | The look of the overview and a close-up, on desktop and phone |
| 2. Lots and interaction | Authored lot layout, states, dimension lines, camera presets, mini-map, list view | Interaction feel (recorded screen capture) |
| 3. Buyer experience | Drawer, filters, compare, house viewer, calculator, reserve flow, e-mail | Full buyer walkthrough |
| 4. Admin | Scene editor, asset library, terrain tools, pipeline, roles, audit | Admin walkthrough |
| 5. Hardening | Tests, CI, security review, performance pass, accessibility pass (axe, keyboard, screen reader spot check), deploy docs | Release checklist |

Acceptance criteria (all measurable):
1. Lighthouse (desktop, production build): performance 85+, accessibility 95+, best practices 95+.
2. 300-lot seed renders at 60 fps on a mid-range laptop (record frame times) and 30 fps on a mid-range phone.
3. First meaningful render under 3 seconds on a fast connection, under 8 seconds on throttled "Fast 3G" with a progressive loading state.
4. Every screen reviewed at 390, 834 and 1440 px with no horizontal scroll, no overlap, all tap targets 44px or larger on touch.
5. axe reports zero serious or critical issues; all flows work by keyboard.
6. The seed subdivision looks like a real neighbourhood (reviewed by you against a reference), not a grid with scattered boxes.
7. E2E suite green in CI; typecheck, lint and audit clean.
8. A new developer can go from clone to running app in under 15 minutes following the README.

## 13. Working agreement

- Keep replies short and plain, no em-dashes (your preference).
- Say when something is an assumption, and say when something was not tested.
- Do not claim a screen "looks good". Show the screenshots and list the known weak spots.
- Ask before spending on external services (paid map tiles, hosting) or downloading large datasets.
- Never ship demo credentials in a production profile.

## 14. Decisions I need from you

Defaults in bold; reply "go" to accept all.

1. **Real site or fictional?** Do you have a real property (address or coordinates, boundary, CAD/PDF plan, drone/satellite image)? Default: fictional site in a real-looking location, with real OSM context fetched for a coordinate you choose.
2. **Location for context data** (lat/lon or a city). Default: you pick; without one I use a generic coastal-plain location.
3. **Accent color and mood.** Default: deep teal on warm neutrals, light theme public site.
4. **Brand name and logo.** Default: keep "Sunrise Hills" as a demo project and a simple wordmark.
5. **Buyer flow depth.** Default: reserve and inquire with e-mail confirmation, no online payments. Say if you need payment (gateway) or document upload (IDs, proof of income).
6. **Scale.** Default: one developer, up to 5 projects, up to 400 lots each.
7. **Who uses it.** Default: public buyers, sales staff, one admin. Add roles if there are agents/brokers with their own lots.
8. **House models.** Do you have real GLBs? Default: I model three proper houses.
9. **Hosting target.** Default: runs locally on XAMPP now; Docker and a Linux VPS runbook included.
10. **Class use.** Do you want the DBMS teaching material to grow (slides, a student version with intentional exercises, an SQL-only branch)? Default: keep `docs/DATABASE.md` and add an exercise sheet at the end.
11. **Language/currency.** Default: English UI, PHP, sqm.

---

## 15. Paste-ready prompt

Copy everything inside the box and send it when you approve the decisions.

```
Rebuild the visual layer and the product quality of the Lot Selector in C:\Users\PC\LotSelector, following docs/DETAILED_PROMPT.md (this repo). Treat that file as the spec.

Context: the app already works (React + R3F + Express + Prisma + MariaDB, admin, inquiries, roles, audit, docs/DATABASE.md). It looks generic and the 3D scene is a toy. I want it to look like a real estate visualization product, based on the city-slab reference I sent: terrain slab with cut edge and ground layers, white massing context buildings with outlines, authored roads, water and green layers with toggles, and colored lots that stand out.

Decisions: [paste your answers to section 14, or "all defaults"].

Rules:
- Work phase by phase (section 12). After each phase, stop, run the app, take screenshots at 390, 834 and 1440 px, list known weak spots honestly, and wait for my approval.
- Meet the quality bar in section 3. No random scatter, no placeholder-looking geometry, no emoji, no stock gradients. Everything authored from data.
- Keep existing features working and keep tests green; add tests as specified.
- Record every asset source and license in ASSETS.md.
- Keep replies short, no em-dashes. Tell me every assumption you change and everything you did not test.
- Do not push, deploy or spend money without asking.

Start with Phase 0: confirm the decisions, collect the site data, and show me an art direction board (type, colors, three reference screenshots) before writing scene code.
```
