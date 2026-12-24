// Camera for the site: orbit, pan and zoom with limits, fly-to presets framed in the part of the screen the
// panels leave free, keyboard control, and a turntable mode for the model viewer.
import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import type { OrbitControls as OC } from "three-stdlib";
import type { Lot } from "../api";
import { useStore } from "../store";
import { centroid, lineOf, type SceneRoad } from "./geo";
import type { SiteBounds } from "./ground";
import { daylightAt } from "./Daylight";
import { PROBE_VIEW } from "./PerfProbe";
import { makeFrame } from "./city/frame";
import { makeTour, type Tour } from "./tour";

interface Props {
  focus: { x: number; y: number; z: number; radius: number } | null;
  overview: { x: number; z: number; radius: number };
  bounds: SiteBounds;
  lots: Lot[];
  roads: SceneRoad[];
  heightAt: (x: number, z: number) => number;
  /** model viewer: orbit this box instead of the site */
  showroom: { x: number; y: number; z: number; radius: number } | null;
  /** false until the loading screen lifts; the camera then settles from a little further out */
  ready: boolean;
}

const MAX_POLAR = Math.PI / 2 - 0.08; // just above the horizon, so the camera never goes under the ground
const MIN_DISTANCE = 14;
type Goal = { target: THREE.Vector3; pos: THREE.Vector3 };

/** The part of the canvas no panel covers, in CSS pixels relative to the canvas. */
function freeRect(canvas: HTMLElement) {
  const r = canvas.getBoundingClientRect();
  const q = (sel: string) => document.querySelector(sel)?.getBoundingClientRect();
  if (useStore.getState().tour) return { x: 0, y: 0, w: r.width, h: r.height, W: r.width, H: r.height }; // the panels have stepped aside
  const modal = q(".modal-canvas");
  if (modal && modal.width > 0) return { x: modal.left - r.left, y: modal.top - r.top, w: modal.width, h: modal.height, W: r.width, H: r.height };
  let left = r.left, right = r.right, top = r.top, bottom = r.bottom;
  const bar = q(".brandbar"), find = q(".find"), drawer = q(".drawer"), ctl = q(".viewctl");
  if (bar) top = Math.max(top, bar.bottom);
  if (r.width < 720) {
    if (find && find.height < r.height * 0.3) top = Math.max(top, find.bottom);
    if (drawer) bottom = Math.min(bottom, drawer.top);
    else if (ctl) bottom = Math.min(bottom, ctl.top);
  } else {
    if (find && find.height > 160) left = Math.max(left, find.right);
    if (drawer) right = Math.min(right, drawer.left);
    if (ctl) bottom = Math.min(bottom, ctl.top);
  }
  // a panel that covers nearly everything is ignored rather than framed around
  if (right - left < r.width * 0.3) { left = r.left; right = r.right; }
  if (bottom - top < r.height * 0.25) { top = r.top; bottom = r.bottom; }
  return { x: left - r.left, y: top - r.top, w: right - left, h: bottom - top, W: r.width, H: r.height };
}

export function CameraRig({ focus, overview, bounds, lots, roads, heightAt, showroom, ready }: Props) {
  const controls = useRef<OC>(null!);
  const { camera, gl, invalidate } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const goal = useRef<Goal | null>(null);
  const view = useStore((s) => s.view);
  const lastView = useRef(view.n);
  const reduced = useMemo(() => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  const free = useRef({ x: 0, y: 0, w: 1, h: 1, W: 1, H: 1 });
  const offset = useRef({ x: 0, y: 0, tx: 0, ty: 0, sky: 0 });
  const saved = useRef<Goal | null>(null);
  const maxDistance = useRef(overview.radius * 5);
  /** the opening camera sweep: eased in spherical coordinates around the site, so it arcs instead of cutting across */
  const intro = useRef<{ from: THREE.Spherical; to: THREE.Spherical; target: THREE.Vector3; t0: number; dur: number } | null>(null);

  /** At a low angle the picture slides down so the skyline and the sky get the top of the frame. Share of the height, by pitch. */
  const skyShift = (dirY: number) => (portraitNow() ? 0.13 : 0.19) * (1 - THREE.MathUtils.smoothstep(dirY, 0.34, 0.62));
  const portraitNow = () => free.current.h > free.current.w * 1.15;

  /** Tangents of the half angles of the free area, as seen from the (shifted) optical centre. */
  const halfTans = () => {
    const f = free.current, t = Math.tan((cam.fov * Math.PI) / 360);
    return { v: t * (f.h / f.H), h: t * (f.W / f.H) * (f.w / f.W) };
  };
  /** Closest distance along dir at which every point lands inside the free area. */
  const fitPoints = (points: THREE.Vector3[], target: THREE.Vector3, dir: THREE.Vector3, margin = 0.9) => {
    const { v: v0, h } = halfTans();
    const v = v0 * (1 - 2 * skyShift(dir.y) * (free.current.H / Math.max(1, free.current.h)));
    const fwd = dir.clone().negate();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    right.normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
    let lo = 5, hi = 6000;
    const p = new THREE.Vector3(), eye = new THREE.Vector3();
    for (let i = 0; i < 28; i++) {
      const d = (lo + hi) / 2;
      eye.copy(target).addScaledVector(dir, d);
      const ok = points.every((q) => {
        p.copy(q).sub(eye);
        const z = p.dot(fwd);
        return z > 1 && Math.abs(p.dot(right) / z) <= h * margin && Math.abs(p.dot(up) / z) <= v * margin;
      });
      if (ok) hi = d; else lo = d;
    }
    return hi;
  };
  const fitSphere = (radius: number) => { const { v, h } = halfTans(); return radius / Math.sin(Math.atan(Math.min(v, h))); };

  // what the overview has to show: every lot corner, at ground level and at roof height
  const corners = useMemo(() => {
    const out: THREE.Vector3[] = [];
    for (const l of lots) for (const [x, z] of l.polygon) for (const y of [0, 8]) out.push(new THREE.Vector3(x, l.elevation + y, z));
    return out;
  }, [lots]);

  const overviewGoal = (): Goal => {
    const target = new THREE.Vector3(overview.x, 0, overview.z);
    // look along the short side of the site when the free area is tall (phones), along the long side otherwise
    const wide = bounds.maxX - bounds.minX >= bounds.maxZ - bounds.minZ;
    const portrait = portraitNow();
    // a low, cinematic angle with the city and the bay behind the lots; steeper on phones, where the site has to fill the height and the bay closes the view
    const up = portrait ? 0.56 : 0.33;
    // the side the city frame opens to: over the lots toward downtown (see city/frame.ts), or along the site on a tall screen
    const dir = (wide !== portrait ? new THREE.Vector3(0.32, up, 1) : new THREE.Vector3(1, up, wide ? 0.45 : -0.45)).normalize();
    const d = fitPoints(corners, target, dir, portrait ? 0.9 : 0.96);
    maxDistance.current = Math.max(d * 2.6, 420);
    return { target, pos: target.clone().addScaledVector(dir, d) };
  };

  const lotGoal = (close: boolean): Goal => {
    if (!focus) return overviewGoal();
    const target = new THREE.Vector3(focus.x, focus.y + 1.5, focus.z);
    // keep the current viewing direction, but stay above a comfortable oblique angle
    const dir = cam.position.clone().sub(controls.current.target).normalize();
    dir.y = THREE.MathUtils.clamp(dir.y, 0.55, 0.82);
    dir.normalize();
    const d = Math.max(MIN_DISTANCE + 6, fitSphere(close ? focus.radius * 1.35 : Math.max(focus.radius * 2.1, 26)));
    return { target, pos: target.clone().addScaledVector(dir, d) };
  };

  const planGoal = (): Goal => {
    const dir = new THREE.Vector3(0, 1, 0.0005).normalize(); // straight down, north up
    if (focus) {
      const target = new THREE.Vector3(focus.x, focus.y, focus.z);
      return { target, pos: target.clone().addScaledVector(dir, fitSphere(focus.radius * 2.4)) };
    }
    const target = new THREE.Vector3(overview.x, 0, overview.z);
    return { target, pos: target.clone().addScaledVector(dir, fitPoints(corners, target, dir, 0.9)) };
  };

  const roadLines = useMemo(() => roads.map((r) => ({ r, line: lineOf(r) })), [roads]);
  /** Standing on the road: in front of the selected lot, or looking down the main street. */
  const streetGoal = (): Goal => {
    if (!roadLines.length) return lotGoal(true);
    if (focus) {
      let best: number[] | null = null, bd = Infinity, width = 8;
      for (const { r, line } of roadLines) for (const p of line) {
        const d = Math.hypot(p[0] - focus.x, p[1] - focus.z);
        if (d < bd) { bd = d; best = p; width = r.widthM; }
      }
      const n = new THREE.Vector3(best![0] - focus.x, 0, best![1] - focus.z).normalize();
      const target = new THREE.Vector3(focus.x, focus.y + 3, focus.z);
      const pos = new THREE.Vector3(best![0], 0, best![1]).addScaledVector(n, width / 2 + 11);
      pos.y = heightAt(pos.x, pos.z) + 3;
      return { target, pos };
    }
    const { line } = roadLines.reduce((a, b) => (b.line.length > a.line.length ? b : a));
    const a = line[Math.floor(line.length * 0.12)], b = line[Math.floor(line.length * 0.4)];
    return { target: new THREE.Vector3(b[0], heightAt(b[0], b[1]) + 2, b[1]), pos: new THREE.Vector3(a[0], heightAt(a[0], a[1]) + 4, a[1]) };
  };

  /** Keeps a sweeping camera well above the hills it crosses. */
  const clear = (k = 1) => { cam.position.y = Math.max(cam.position.y, heightAt(cam.position.x, cam.position.z) + 6 + 34 * k); };
  /** An arc round the site from a point to a goal. */
  const sweep = (start: THREE.Vector3, g: Goal, dur: number) => {
    const from = new THREE.Spherical().setFromVector3(start.clone().sub(g.target)), to = new THREE.Spherical().setFromVector3(g.pos.clone().sub(g.target));
    // turn the short way round
    while (from.theta - to.theta > Math.PI) from.theta -= Math.PI * 2;
    while (to.theta - from.theta > Math.PI) from.theta += Math.PI * 2;
    intro.current = { from, to, target: g.target, t0: -1, dur };
    invalidate();
  };
  const fly = (g: Goal) => { goal.current = g; invalidate(); };

  // keep the free area and the optical centre current: panels open, close and resize without telling the canvas
  useEffect(() => {
    const measure = () => {
      const f = freeRect(gl.domElement);
      const o = offset.current;
      const tx = f.x + f.w / 2 - f.W / 2, ty = f.y + f.h / 2 - f.H / 2;
      const changed = Math.abs(tx - o.tx) > 0.5 || Math.abs(ty - o.ty) > 0.5 || Math.abs(f.w - free.current.w) > 0.5 || Math.abs(f.h - free.current.h) > 0.5;
      free.current = f;
      if (changed) { o.tx = tx; o.ty = ty; invalidate(); }
    };
    measure();
    const id = setInterval(measure, 200);
    window.addEventListener("resize", measure);
    return () => { clearInterval(id); window.removeEventListener("resize", measure); };
  }, [gl, invalidate]);

  // first view: the overview, from further out until the loading screen lifts
  const started = useRef(false);
  useEffect(() => {
    free.current = freeRect(gl.domElement);
    const g = overviewGoal();
    if (!ready && !reduced && useStore.getState().selectedId == null) {
      // the opening shot starts high and well round to one side, then sweeps in (see the intro in useFrame)
      const sph = new THREE.Spherical().setFromVector3(g.pos.clone().sub(g.target));
      // a drone take-off: low over the fields with the sun and the sky ahead, then it climbs and turns onto the site
      const sun = daylightAt(useStore.getState().hour).sunDir;
      sph.radius *= 1.9;
      sph.phi = 1.4;
      sph.theta = Math.atan2(-sun.x, -sun.z) + 0.35; // camera on the far side of the site from the sun, looking toward it
      cam.position.setFromSpherical(sph).add(g.target);
      clear();
    } else cam.position.copy(g.pos);
    controls.current.target.copy(g.target);
    controls.current.update();
    started.current = false;
    invalidate();
  }, [overview.x, overview.z, overview.radius]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    if (showroom) return;
    free.current = freeRect(gl.domElement);
    const g = focus ? lotGoal(false) : overviewGoal();
    if (reduced || focus) { fly(g); return; }
    sweep(cam.position, g, 5.2);
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // selection changes: fly to the lot. Clearing the selection leaves the camera where the buyer put it.
  useEffect(() => {
    if (!started.current || showroom || !focus) return;
    free.current = freeRect(gl.domElement);
    fly(lotGoal(false));
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  // view preset buttons
  useEffect(() => {
    if (view.n === lastView.current) return;
    lastView.current = view.n;
    if (showroom) return;
    free.current = freeRect(gl.domElement);
    fly(view.preset === "overview" ? overviewGoal() : view.preset === "lot" ? lotGoal(true) : view.preset === "street" ? streetGoal() : planGoal());
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps

  // the drone tour. However it ends, the camera glides back to the overview.
  const tour = useStore((s) => s.tour);
  const lookAt = useRef(new THREE.Vector3());
  const flight = useRef<{ path: Tour; t: number } | null>(null);
  useEffect(() => {
    const c = controls.current;
    if (!tour || showroom || !started.current) { if (tour) useStore.getState().setTour(false); return; }
    goal.current = null; intro.current = null;
    if (useStore.getState().selectedId != null) useStore.getState().select(null);
    const end = overviewGoal(), long = roadLines.length ? roadLines.reduce((a, b) => (b.line.length > a.line.length ? b : a)).line : [];
    flight.current = { t: 0, path: makeTour(makeFrame(bounds), long, { eye: cam.position.clone(), look: c.target.clone() }, { eye: end.pos, look: end.target }, heightAt) };
    lookAt.current.copy(c.target);
    PROBE_VIEW.flight = flight.current;
    c.enabled = false; // its limits keep the camera near the site
    invalidate();
    return () => {
      const done = !flight.current;
      flight.current = null;
      c.enabled = true;
      free.current = freeRect(gl.domElement);
      const g = overviewGoal();
      c.target.copy(g.target);
      if (done || reduced) { cam.position.copy(g.pos); c.update(); invalidate(); return; }
      sweep(cam.position, g, 2.6);
    };
  }, [tour]); // eslint-disable-line react-hooks/exhaustive-deps

  // model viewer: park the site camera, orbit the model, and put everything back afterwards
  useEffect(() => {
    const c = controls.current;
    if (!showroom) return;
    saved.current = { target: c.target.clone(), pos: cam.position.clone() };
    goal.current = null;
    free.current = freeRect(gl.domElement);
    const target = new THREE.Vector3(showroom.x, showroom.y, showroom.z);
    const d = fitSphere(showroom.radius) * 1.08;
    c.minDistance = showroom.radius * 0.9;
    c.maxDistance = d * 2.5;
    c.target.copy(target);
    cam.position.copy(target).addScaledVector(new THREE.Vector3(0.62, 0.42, 0.66).normalize(), d);
    c.autoRotate = !reduced;
    c.autoRotateSpeed = 1.2;
    c.enablePan = false;
    c.update();
    invalidate();
    return () => {
      c.autoRotate = false;
      c.enablePan = true;
      c.minDistance = MIN_DISTANCE;
      c.maxDistance = maxDistance.current;
      if (saved.current) { c.target.copy(saved.current.target); cam.position.copy(saved.current.pos); }
      c.update();
      invalidate();
    };
  }, [showroom?.x, showroom?.y, showroom?.z, showroom?.radius]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Orbit, zoom or pan by a step, eased like a fly-to. Used by the keyboard. */
  const nudge = (dTheta: number, dPhi: number, zoom: number, panRight = 0, panForward = 0) => {
    const c = controls.current;
    const base = goal.current ?? { target: c.target.clone(), pos: cam.position.clone() };
    const sph = new THREE.Spherical().setFromVector3(base.pos.clone().sub(base.target));
    sph.theta += dTheta;
    sph.phi = THREE.MathUtils.clamp(sph.phi + dPhi, 0.02, MAX_POLAR);
    sph.radius = THREE.MathUtils.clamp(sph.radius * zoom, c.minDistance, c.maxDistance);
    const target = base.target.clone();
    if (panRight || panForward) {
      const f = new THREE.Vector3(-Math.sin(sph.theta), 0, -Math.cos(sph.theta)), r = new THREE.Vector3(-f.z, 0, f.x);
      target.addScaledVector(r, panRight * sph.radius).addScaledVector(f, panForward * sph.radius);
      clampTarget(target);
    }
    fly({ target, pos: new THREE.Vector3().setFromSpherical(sph).add(target) });
  };

  const clampTarget = (t: THREE.Vector3) => {
    const m = overview.radius * 0.3;
    t.x = THREE.MathUtils.clamp(t.x, bounds.minX - m, bounds.maxX + m);
    t.z = THREE.MathUtils.clamp(t.z, bounds.minZ - m, bounds.maxZ + m);
    t.y = THREE.MathUtils.clamp(t.y, -2, 40);
  };

  // keyboard: arrows orbit (with Shift: pan), + and - zoom, 0 resets, Tab walks the lots, Enter selects
  useEffect(() => {
    const wrap = gl.domElement.closest(".canvas-wrap") as HTMLElement | null;
    if (!wrap) return;
    const onKey = (e: KeyboardEvent) => {
      if (showroom || e.altKey || e.ctrlKey || e.metaKey) return;
      const s = useStore.getState();
      const step = e.shiftKey;
      let handled = true;
      switch (e.key) {
        case "ArrowLeft": step ? nudge(0, 0, 1, -0.12) : nudge(-0.2, 0, 1); break;
        case "ArrowRight": step ? nudge(0, 0, 1, 0.12) : nudge(0.2, 0, 1); break;
        case "ArrowUp": step ? nudge(0, 0, 1, 0, 0.12) : nudge(0, -0.12, 1); break;
        case "ArrowDown": step ? nudge(0, 0, 1, 0, -0.12) : nudge(0, 0.12, 1); break;
        case "+": case "=": nudge(0, 0, 0.8); break;
        case "-": case "_": nudge(0, 0, 1.25); break;
        case "0": case "Home": s.requestView("overview"); break;
        case "Enter": case " ":
          if (s.focusId != null) s.select(s.focusId); else handled = false;
          break;
        case "Tab": {
          const i = lots.findIndex((l) => l.id === s.focusId);
          const next = i < 0 ? (e.shiftKey ? lots.length - 1 : 0) : i + (e.shiftKey ? -1 : 1);
          // past either end, Tab leaves the map like any other control
          if (next < 0 || next >= lots.length || (i < 0 && e.shiftKey)) { s.setFocus(null); handled = false; break; }
          const lot = lots[next];
          s.setFocus(lot.id);
          // bring the lot to the middle without changing angle or zoom
          const [x, z] = centroid(lot.polygon);
          const c = controls.current;
          const d = new THREE.Vector3(x - c.target.x, lot.elevation - c.target.y, z - c.target.z);
          fly({ target: c.target.clone().add(d), pos: cam.position.clone().add(d) });
          break;
        }
        default: handled = false;
      }
      if (handled) e.preventDefault();
    };
    const onBlur = () => useStore.getState().setFocus(null);
    wrap.addEventListener("keydown", onKey);
    wrap.addEventListener("blur", onBlur);
    return () => { wrap.removeEventListener("keydown", onKey); wrap.removeEventListener("blur", onBlur); };
  }, [gl, lots, showroom, overview, bounds]); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame((_, dt) => {
    if (PROBE_VIEW.on) return;
    const c = controls.current;
    // ease the optical centre toward the middle of the free area
    const o = offset.current;
    const f = free.current;
    const at = flight.current ? lookAt.current : c.target, aim = cam.position.y - at.y;
    // the tour looks straight at things, so the shift fades out after the start and back in before the end
    const steady = flight.current ? 1 - THREE.MathUtils.smoothstep(Math.min(flight.current.t, flight.current.path.length - flight.current.t), 0, 5) : 1;
    const sky = showroom ? 0 : f.H * steady * skyShift(aim / Math.max(1, cam.position.distanceTo(at)));
    if (o.x !== o.tx || o.y !== o.ty || Math.abs(sky - o.sky) > 0.2 || cam.view?.fullWidth !== f.W || cam.view?.fullHeight !== f.H) {
      const k = reduced || showroom || !started.current ? 1 : 1 - Math.pow(0.0015, Math.min(dt, 0.05));
      o.x += (o.tx - o.x) * k;
      o.y += (o.ty - o.y) * k;
      if (Math.abs(o.tx - o.x) < 0.3) o.x = o.tx;
      if (Math.abs(o.ty - o.y) < 0.3) o.y = o.ty;
      o.sky = sky;
      if (f.W > 1 && f.H > 1) cam.setViewOffset(f.W, f.H, -o.x, -(o.y + o.sky), f.W, f.H);
      if (o.x !== o.tx || o.y !== o.ty) invalidate();
    }
    if (showroom) { if (c.autoRotate) invalidate(); return; }
    const fl = flight.current;
    if (fl) {
      fl.t += THREE.MathUtils.clamp(dt, 0, 1 / 20);
      fl.path.at(fl.t, cam.position, lookAt.current);
      cam.lookAt(lookAt.current);
      if (fl.t >= fl.path.length) { flight.current = null; useStore.getState().setTour(false); }
      invalidate();
      return;
    }
    const it = intro.current;
    if (it) {
      // time runs with the frames, capped per frame, so a hitch (a shader compiling) pauses the move instead of skipping it
      it.t0 = it.t0 < 0 ? 0 : it.t0 + THREE.MathUtils.clamp(dt, 0, 1 / 30);
      const t = Math.min(1, it.t0 / it.dur);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; // ease in and out
      const sph = new THREE.Spherical(
        THREE.MathUtils.lerp(it.from.radius, it.to.radius, 1 - Math.pow(1 - t, 2.2)),
        THREE.MathUtils.lerp(it.from.phi, it.to.phi, e),
        THREE.MathUtils.lerp(it.from.theta, it.to.theta, e),
      );
      c.maxDistance = Math.max(maxDistance.current, sph.radius + 1);
      c.target.copy(it.target);
      cam.position.setFromSpherical(sph).add(it.target);
      clear(1 - e);
      c.update();
      if (t >= 1) intro.current = null;
      invalidate();
      return;
    }
    c.maxDistance = maxDistance.current;
    const g = goal.current;
    if (!g) return;
    // exponential ease-out: fast start, soft landing, frame-rate independent
    const k = reduced ? 1 : 1 - Math.pow(0.0008, Math.min(dt, 0.05));
    c.target.lerp(g.target, k);
    cam.position.lerp(g.pos, k);
    c.update();
    if (cam.position.distanceTo(g.pos) < 0.05 && c.target.distanceTo(g.target) < 0.05) goal.current = null;
    else invalidate();
  });

  // limits that hold however the camera is moved: stay near the site and above the ground
  const guarding = useRef(false);
  const guard = () => {
    const c = controls.current;
    if (!c || guarding.current || PROBE_VIEW.on) return;
    guarding.current = true;
    if (!showroom) {
      const before = c.target.clone();
      clampTarget(c.target);
      cam.position.add(c.target.clone().sub(before));
      const floor = heightAt(cam.position.x, cam.position.z) + 1.6;
      if (cam.position.y < floor) cam.position.y = floor;
      const off = cam.position.clone().sub(c.target);
      document.documentElement.style.setProperty("--cam-az", `${Math.atan2(off.x, off.z).toFixed(3)}rad`);
    }
    guarding.current = false;
  };

  return (
    <OrbitControls
      ref={controls as any}
      makeDefault
      enableDamping
      dampingFactor={0.1}
      maxPolarAngle={MAX_POLAR}
      minDistance={MIN_DISTANCE}
      maxDistance={overview.radius * 5}
      screenSpacePanning={false}
      zoomToCursor
      onStart={() => { goal.current = null; intro.current = null; }}
      onChange={guard}
    />
  );
}
