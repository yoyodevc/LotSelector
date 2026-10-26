// Low-precision sun and moon positions (after the Astronomical Almanac / Meeus short series).
// Accurate to about a degree for the sun and a few degrees for the moon, which is plenty for lighting.

/** Where the site is. Demo default: Metro Manila. */
export const SITE = { lat: 14.5995, lon: 120.9842, tz: "Asia/Manila", label: "Manila" };

const rad = Math.PI / 180;
const norm360 = (d: number) => ((d % 360) + 360) % 360;

export interface SkyPos {
  alt: number; // radians above the horizon
  az: number; // radians from north, clockwise (east = +90°)
}

const daysSinceJ2000 = (date: Date) => date.getTime() / 86400000 + 2440587.5 - 2451545.0;

function horizontal(ra: number, dec: number, d: number, lat: number, lon: number): SkyPos {
  const gmst = norm360(280.46061837 + 360.98564736629 * d); // degrees
  const ha = (gmst + lon) * rad - ra;
  const phi = lat * rad;
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(ha));
  return { alt, az: (az + 2 * Math.PI) % (2 * Math.PI) };
}

export function sunPosition(date: Date, lat = SITE.lat, lon = SITE.lon) {
  const d = daysSinceJ2000(date);
  const g = norm360(357.529 + 0.98560028 * d) * rad;
  const q = norm360(280.459 + 0.98564736 * d);
  const L = norm360(q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad; // ecliptic longitude
  const e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  return { ...horizontal(ra, dec, d, lat, lon), eclLon: L };
}

export function moonPosition(date: Date, lat = SITE.lat, lon = SITE.lon) {
  const d = daysSinceJ2000(date);
  const L = norm360(218.316 + 13.176396 * d);
  const M = norm360(134.963 + 13.064993 * d) * rad;
  const F = norm360(93.272 + 13.22935 * d) * rad;
  const lam = (L + 6.289 * Math.sin(M)) * rad; // ecliptic longitude
  const beta = 5.128 * Math.sin(F) * rad; // ecliptic latitude
  const e = 23.4397 * rad;
  const ra = Math.atan2(Math.sin(lam) * Math.cos(e) - Math.tan(beta) * Math.sin(e), Math.cos(lam));
  const dec = Math.asin(Math.sin(beta) * Math.cos(e) + Math.cos(beta) * Math.sin(e) * Math.sin(lam));
  const sun = sunPosition(date, lat, lon);
  // elongation from the sun gives the illuminated fraction (0 new, 1 full)
  const elong = Math.acos(Math.cos(beta) * Math.cos(lam - sun.eclLon));
  const illum = (1 - Math.cos(elong)) / 2;
  return { ...horizontal(ra, dec, d, lat, lon), illum };
}

/** Scene direction for a sky position. Scene axes: x east, y up, z south. */
export function skyDir(p: SkyPos): [number, number, number] {
  const c = Math.cos(p.alt);
  return [c * Math.sin(p.az), Math.sin(p.alt), -c * Math.cos(p.az)];
}

/** Today's date parts in the site's time zone. */
// Intl formatters are slow to construct, so build them once
const fmtDay = new Intl.DateTimeFormat("en-CA", { timeZone: SITE.tz, year: "numeric", month: "2-digit", day: "2-digit" });
const fmtParts = new Intl.DateTimeFormat("en-US", { timeZone: SITE.tz, hour12: false, hour: "2-digit", minute: "2-digit", year: "numeric", month: "2-digit", day: "2-digit" });
const sunTimesCache = new Map<string, { rise: Date | null; set: Date | null }>();

function siteDay(date: Date) {
  const parts = fmtDay.formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { y: get("year"), m: get("month"), d: get("day") };
}

/** UTC offset of the site's time zone in hours, at the given moment. */
function tzOffsetHours(date: Date) {
  const s = fmtParts.formatToParts(date);
  const g = (t: string) => Number(s.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"));
  return Math.round((asUtc - date.getTime()) / 60000) / 60;
}

/** The moment at a given local hour (0..24) today, in the site's time zone. */
export function siteTime(hour: number, now = new Date()) {
  const { y, m, d } = siteDay(now);
  const off = tzOffsetHours(now);
  return new Date(Date.UTC(y, m - 1, d, 0, 0) + (hour - off) * 3600000);
}

/** Local hour (0..24) at the site for a moment. */
export function siteHour(date: Date) {
  const s = fmtParts.formatToParts(date);
  const g = (t: string) => Number(s.find((p) => p.type === t)!.value);
  return (g("hour") % 24) + g("minute") / 60;
}

/** Sunrise and sunset today at the site (sun's upper limb at the horizon, with refraction: -0.833°). */
export function sunTimes(now = new Date()) {
  const { y, m, d } = siteDay(now);
  const key = `${y}-${m}-${d}`;
  const hit = sunTimesCache.get(key);
  if (hit) return hit;
  const h0 = -0.833 * rad;
  let rise: Date | null = null, set: Date | null = null;
  let prev = sunPosition(siteTime(0, now)).alt;
  for (let m = 2; m <= 24 * 60; m += 2) {
    const t = siteTime(m / 60, now);
    const a = sunPosition(t).alt;
    if (prev < h0 && a >= h0 && !rise) rise = t;
    if (prev >= h0 && a < h0 && !set) set = t;
    prev = a;
  }
  const out = { rise, set };
  sunTimesCache.set(key, out);
  return out;
}

export const fmtSiteTime = (date: Date | null) =>
  date ? new Intl.DateTimeFormat("en-PH", { timeZone: SITE.tz, hour: "numeric", minute: "2-digit" }).format(date) : "none";
