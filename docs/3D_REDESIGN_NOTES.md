# 3D view: how it works and what changed

## The city version (December 2026)

The site now sits in a full city: a bay with a bridge, islands and boats, a downtown, suburbs with gardens, parks, schools, traffic, and real mountains behind it. Pictures are in `docs/3d-redesign/city-*.jpg`, numbers in `docs/3D_PERF.md`. No API response, Prisma schema or admin page was changed.

The surroundings are an illustration. They are laid out around whatever lots the project has and do not show the real neighbourhood. The Display menu says so. For a real project, decide whether buyers should see a downtown and a bay that are not there.

### Where things are
- `scene/city/frame.ts` places everything with the city's own compass, so any site gets a city that fits: coast, downtown, boulevard, blocks.
- `scene/city/plan.ts` plans streets, buildings, houses and trees. `streets.ts` and `landmap.ts` hold the road network and the ground map.
- `scene/city/Land.tsx` draws all ground, roads and pavements in one shader. `relief.ts` and `Mountains.tsx` add the mountains.
- `scene/city/Buildings.tsx`, `Homes.tsx`, `Trees.tsx`, `Gardens.tsx`, `Sea.tsx`, `Traffic.tsx` draw the rest, each in a few draw calls.
- `scene/atmos.ts` holds the light, haze, shadows and tone curve that every material shares. `Daylight.tsx` sets the colours for the hour.
- `scene/tour.ts` is the flight path of the Tour button.
- `scene/quality.ts` decides how much a device gets.

### Mountains: data and credit
Height and colour come from a 21 km square of the Zambales range: Copernicus DEM GLO-30 and one Sentinel-2 picture (30 January 2023), reduced to `public/scene/relief.png`, `mountains.webp` and `mountains-small.webp`. The licence asks for this credit, which is in the Display menu. Keep it there as long as the files are used:

> Contains modified Copernicus Sentinel data 2023. Copernicus DEM © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA, all rights reserved.

### Demo houses
The three demo models have more detail, and carry hints for the garden planner (where the door and the garage are). An installation that already has its own data gets the new files with `npm run refresh-models -w apps/api`. That does not touch the database.

### Tests
`scripts/e2e.mjs` has 55 checks. `--only desktop,phone` runs some of its parts. New: the tour, and a device that loses its graphics context for good.

---

# The earlier redesign

This goes with `docs/3D_PERF.md` (numbers) and `docs/3d-redesign/` (before and after screenshots). It follows the task list in `3D_REDESIGN_TASKS.md`. No API response, Prisma schema or admin page was changed.

## What changed

### Lots (`scene/Lots.tsx`, replaces `LotMesh.tsx`)
- Every lot is drawn in one mesh. Status colour, the hatch and dot patterns, the dashed setback line and a pale kerb around each parcel are all drawn by the shader. The per lot canvas textures are gone.
- Hover, selection, filter fade and the lift come from a small data texture with one texel per lot. One frame callback animates it, and only while something is moving.
- Lot numbers are one instanced draw call that always faces the camera. They stay at a readable size on screen and fade out when lots get too small to label (far zoom on a 250 lot project).
- Picking uses the same mesh. A drag that ends on a lot no longer selects it. A second tap on the selected lot moves in closer instead of deselecting. Escape and a click on empty ground still clear the selection.
- The lot `elevation` field now shows: the slab sits at its elevation and the ground is graded to meet it.

### Houses (`scene/houses.ts`, `scene/Houses.tsx`, replaces `HouseModel.tsx`)
- Sold and reserved lots show a house at first load. The model is one of the lot's linked models, always the same one for the same lot. A lot with no linked models borrows from the project's models.
- Houses face the frontage (first polygon edge), stay 1.5 m inside the lot edge and sit a little back from the road. If a model is too wide for the lot it is scaled down and the drawer says so.
- Selecting an open lot shows its first linked model that fits, straight away. The drawer swaps models or clears the lot.
- Models are fetched once with progress, normalised once (origin to the footprint centre, base on the ground, units guessed from size and brought to meters) and drawn with instancing. Plain coloured materials are merged, so each demo house costs two draw calls for any number of copies.
- A file that is missing, not a GLB, over 60 MB or over 1.5 million triangles becomes a plain massing block and the map carries on. Before, one failed download took the whole page down.
- Draco and meshopt compressed GLBs load. The Draco decoder is in `apps/web/public/draco` and is only fetched if a model needs it.
- The neighbour houses on the far roads are removed.

### Scene (`scene/Terrain.tsx`, `scene/ground.ts`, `scene/Daylight.tsx`, `scene/Streets.tsx`)
- The land is now a rounded slab on a paper coloured table, like an architect's site model, in the same paper, ink and teal as the panels. The margin went from 170 m to 38 m and the hills from 34 m to 4 m, so the lots fill the first view.
- Roads, footpaths, the park and lamps follow the graded ground. All roads together are six draw calls.
- Fixed while here: the subdivision's own roads were drawn black because their triangles faced down. They are asphalt grey with visible footpaths and kerbs now.
- Trees are a frame around the site and palms along the streets. Grass tufts went from 26,000 to 5,000 and only on the high tier.

### Camera and controls (`scene/CameraRig.tsx`)
- Pan is limited to the site, zoom has a minimum and a maximum that follows the screen size, and the camera cannot go below the ground.
- Fly-to framing measures the panels. The view is centred in the area the Find panel, the drawer or the bottom sheet leave free, on any screen size. The hard coded 14 m and 18 m offsets are gone.
- Presets: Overview (also the reset), Plan (north up), Lot, and a new Street view. On phones the overview turns the site so its long side runs up the screen.
- The compass turns with the camera. Clicking it gives the plan view.
- Keyboard: focus the map, then arrows orbit, Shift and arrows pan, plus and minus zoom, 0 resets, Tab walks the lots with a visible outline, Enter selects. The focused and selected lot are announced to screen readers.
- The fake `resize` events in `Viewer.tsx` are gone. Pointer positions are now read from the canvas box at the moment of each event, and the renderer size is synced by a ResizeObserver. A scripted test rotates a phone and taps a known lot both ways.

### Quality and performance (`scene/quality.ts`, `scene/SiteScene.tsx`)
- Three tiers. The starting tier comes from the GPU name, cores, memory, screen size and pointer type. Frame times while the map is moving step it down, or up if there is clear headroom. The buyer can also pick Low, Medium or High in the Display menu.
- The map draws on demand. When nothing moves, nothing is drawn. Wind sway and the pulsing selection glow were removed to make that possible.
- The shadow map is drawn once and again only when a house, the time of day or the tier changes.
- WebGL context loss shows a notice and restores. If it does not come back in 5 seconds the page switches to the list with a message.
- The model viewer no longer has its own canvas. The map canvas is lifted above the dialog, clipped to its window, and the scene shows the model on a turntable. One WebGL context on the page.
- The map, the admin and the landing page are separate bundles. The landing page does not download three.js. Ambient occlusion and SMAA are a separate chunk that only the high tier downloads.

### Interface (`Viewer.tsx`, `components/`, `styles.css`)
- Status legend on the map, small and centred above the view buttons on phones.
- The loading bar shows real progress (house model downloads, then the first drawn frame) and the camera settles in from further out when it lifts.
- On phones the lot sheet opens as a peek with the lot number, status and price, and drags or taps open. The view buttons sit above the peek.
- A "tap a lot to see details" hint shows once and never again after the first touch.
- View buttons are icons only on phones.

## What was removed on purpose
Some of this came back later in another form: the sky, clouds and stars, the neighbourhood, and movement (see the city version above).
- Sky dome shader, stars, moon with real phase, clouds and the live clock. What is left is a time of day slider from 5 AM to 7:30 PM that moves the real sun for the site, with a paper to sky backdrop. The default is a fixed 10 AM so the site always looks its best on first load.
- Neighbour streets and houses outside the subdivision, and the cut-away rock strata around the terrain.
- Wind animation on trees and grass, and the selection pulse.
- The "Neighbouring buildings" layer toggle. It is now "Houses on sold and reserved lots".
- Deselecting a lot no longer flies the camera back to the overview. The camera stays where the buyer put it.

## Left for later
- The frame rate budget could not be checked here. See `docs/3D_PERF.md`: the test machine has no GPU. It needs one run on a real mid range phone.
- A model with a different up axis cannot be detected reliably, so it is not corrected. Units and origin are.
- The 60 MB and 1.5 million triangle limits are generous. Real uploads of that size will be slow on phones. A smaller upload limit or compression on upload belongs in the admin and API, which were out of scope.
- Street palms are the biggest share of triangles on large projects (about 300 palms at 250 lots). They could thin out on the low tier.
- Lots that are concave in a way the centre cannot see every edge get no setback line. They still draw, colour and select correctly.
- `SITE` in `scene/celestial.ts` is still fixed to Manila. A per project location would need a new optional field.

## How to check it
```
VITE_DEMO=true npm run build
node apps/web/scripts/serve-dist.mjs 4173
node apps/web/scripts/e2e.mjs          # all checks
node apps/web/scripts/perf.mjs --label mine   # add --tier 2 to force High
node apps/web/scripts/shots.mjs --prefix mine
```
The scripts need Playwright with Chromium. Add `?probe=1` to the map URL to expose the counters they read, and `?tier=0`, `1` or `2` to pin the quality tier.
