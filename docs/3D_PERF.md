# 3D view: speed

The first part is about the map as it is now, with the city around the site. The second part, from the earlier redesign, is kept for comparison.

## The city version

Raw numbers: `docs/3d-redesign/perf-city.json`. They come from a machine without a graphics chip, where the browser draws on the CPU. Draw calls, triangles, textures and download size carry over to real devices. Frame rates and loading times do not, and nobody has timed this on a real phone or PC yet.

There are now two separate choices:

- **How much is built** (`detail`): 0 for weak phones, 1 for ordinary phones and small laptops, 2 for everything else. Chosen once, from the chip name, cores and memory, and corrected by timing two frames behind the loading screen.
- **How it is drawn** (`tier`): Low, Medium or High, which can change while the map runs.

| | | Low (weak phones) | Medium (phones) | High (computers) |
|---|---|---|---|---|
| 28 lots | Draw calls | 60 | 59 | 98 |
| | Triangles | 225,707 | 371,415 | 935,370 |
| | Textures | 15 | 21 | 52 |
| 250 lots | Draw calls | 80 | 80 | 126 |
| | Triangles | 1,048,989 | 1,220,475 | 2,041,402 |
| All | JavaScript for the map (gzip) | 399 KB | 399 KB | 553 KB |

One frame on the CPU renderer, 393 by 780 phone screen, same machine and same day:

| | Before the city | Now |
|---|---|---|
| Medium | 607 ms | 662 ms |
| Low | 297 ms | 176 ms |

So a weak phone has less work to do than before, although it now shows a city, and an ordinary phone has about a tenth more.

### Sharpness on phones

Phones used to get 1.5 pixels per CSS pixel whatever they could do, on screens that have two and a half to three. That looks soft. Now the map times a real frame behind the loading screen and picks the sharpness that fits in 11 ms, up to the full screen on iPhones and 2.25 on Android, where asking for too much memory can cost the whole map.

A slow beat alone no longer lowers the quality. iPhones draw web pages at 30 pictures a second in Low Power Mode, when warm, and inside another page until they are touched. The map times a frame first, and only steps down when the phone is really working that long.

### When a device cannot cope

1. Slow frames give up extra sharpness, then a tier, then picture size while things move. The picture is sharp again as soon as it stands still.
2. If the graphics context is lost, the small city is built instead and remembered for 30 days.
3. If that is lost too, the lots are shown as a list with a message.

`scripts/e2e.mjs --only weak` plays through 2 and 3.

### Still open

- A run on a real mid-range Android phone and on an ordinary PC.
- 250 lots: about 1 million triangles on Low, mostly the demo houses, which have more detail now. A real project of that size would want lighter house models for distant lots.

---

# The earlier redesign: before and after

Raw numbers are in `docs/3d-redesign/perf-before.json` and `perf-after.json`. Both come from `apps/web/scripts/perf.mjs` on the same machine, against the demo build.

### Read this first

The machine these were measured on has no GPU. Chromium draws WebGL on the CPU there (SwiftShader), so the frame rates below are a few frames per second for both the old and the new scene. They are only good for comparing before with after. They say nothing about what a real phone will show.

The numbers that do carry over to real devices are draw calls, triangles, textures and download size, because they do not depend on the GPU.

## Budget

Set in task 1 of `3D_REDESIGN_TASKS.md`:

| Target | Result |
|---|---|
| Under 400 draw calls at 250 lots | **Met.** 52 on Low and 63 on High, down from 1,053. |
| First render under 3 s on desktop | **Met for the first frame** (0.6 to 1.4 s). Fully loaded with houses took 6 to 13 s on the CPU renderer, down from 25 to 27 s. Needs a check on a real GPU. |
| 50 fps or more on a throttled phone at 250 lots | **Not verified.** It cannot be measured without a GPU. The work the GPU has to do dropped a lot (see below), but that is not a frame rate. |

## Numbers

"Phone" is a 390 by 844 screen at 2x pixel density with the CPU slowed 4 times. "250 lots" is the demo project multiplied by `scripts/stress-seed.mjs`.

The old scene had one level of detail. The new one has three, so there are two "after" columns. **Low** is what the map picked for itself on this machine (no shadows, fewer trees). **High** is forced with `--tier 2` (shadows, grass, ambient occlusion) and is the fair like for like against the old scene.

| | | Before | After, Low | After, High |
|---|---|---|---|---|
| Desktop, 28 lots | Draw calls | 289 | 57 | 68 |
| | Triangles | 2,030,990 | 129,398 | 163,880 |
| | Textures | 47 | 8 | 22 |
| | Ready to use | 25.1 s | 6.2 s | 12.2 s |
| | First frame | 1.3 s | 0.8 s | 0.6 s |
| Desktop, 250 lots | Draw calls | 1,053 | 52 | 63 |
| | Triangles | 2,664,976 | 492,038 | 526,520 |
| | Textures | 267 | 8 | 22 |
| | Ready to use | 27.0 s | 10.9 s | 12.9 s |
| Phone, 28 lots | Draw calls | 202 | 57 | 68 |
| | Triangles | 2,030,176 | 129,374 | 163,856 |
| | Ready to use | 30.1 s | 7.5 s | 14.5 s |
| Phone, 250 lots | Draw calls | 707 | 52 | 63 |
| | Triangles | 2,661,714 | 492,038 | 526,520 |
| | Textures | 191 | 8 | 22 |
| | Ready to use | 40.3 s | 12.8 s | 16.3 s |
| All | JavaScript for the map (gzip) | 539 KB | 366 KB | 519 KB |

Frame rate on the CPU renderer, for completeness: 0.8 to 1.2 fps before, 1.7 to 3.5 fps after on Low, 1.3 to 1.6 fps on High. On High the CPU renderer is busy with ambient occlusion, which a real GPU does cheaply, so do not read much into that last figure.

A few things the table does not show:

- Draw calls no longer grow with the number of lots: 250 lots cost about the same as 28.
- Triangles are the last complete frame. The shadow map is drawn once and then reused, so it is not in that count. The old scene redrew shadows every frame.
- The map now only draws when something changes. A still map costs nothing, which matters most for battery and heat on phones. The old scene drew every frame for wind and the selection pulse.
- The landing page and the admin no longer download three.js at all.
- The High tier downloads about the same amount of JavaScript as before. The saving is on Low and Medium, which skip the post processing chunk.

## What still needs doing

One check on a real mid range Android phone and one on an ordinary laptop. Open the map, turn on the frame rate overlay in the browser's developer tools (Rendering, "Frame rendering stats") and orbit for ten seconds. If the phone holds 50 fps on the detail level it picks for itself, the last budget line is met. If it does not, the map should step itself down a level within a few seconds, and that is worth watching for too.

To repeat the table above on any machine:

```
VITE_DEMO=true npm run build
node apps/web/scripts/serve-dist.mjs 4173
node apps/web/scripts/perf.mjs --label mine            # the tier the map picks
node apps/web/scripts/perf.mjs --label mine --tier 2   # forced High
```

Note that the script starts Chromium with the CPU renderer on purpose, so that runs can be compared between machines. Remove the `--use-gl=swiftshader` flags in `perf.mjs` to measure with the machine's own GPU.
