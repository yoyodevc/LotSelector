// Single stroke icon set (1.5px, 24 grid), drawn to match Lucide's proportions.
const PATHS: Record<string, string> = {
  dashboard: "M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z",
  lots: "M3 8l9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5",
  inbox: "M4 13l2-8h12l2 8M4 13v6h16v-6M4 13h5l1 2h4l1-2h5",
  home: "M3 11l9-8 9 8M5 10v10h14V10M10 20v-6h4v6",
  folder: "M3 6h6l2 2h10v11H3z",
  users: "M16 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M21 20v-2a4 4 0 0 0-3-3.9M16 3.1a3.5 3.5 0 0 1 0 6.8",
  log: "M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7",
  logout: "M10 4H5v16h5M15 8l4 4-4 4M19 12H9",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21a8 8 0 0 1 16 0",
  map: "M9 4 3 6.5v13L9 17l6 2.5 6-2.5v-13L15 7zM9 4v13m6-10v12.5",
  x: "M6 6l12 12M18 6 6 18",
  layers: "M12 3 2 8l10 5 10-5zM2 13l10 5 10-5",
  overview: "M3 17 12 21l9-4M3 12l9 4 9-4M12 3 3 7l9 4 9-4z",
  plan: "M4 4h16v16H4zM4 12h16M12 4v16",
  road: "M8 3 5 21M16 3l3 18M12 4v3M12 10.5v3M12 17v3",
  tour: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M10 8.5l5.5 3.5-5.5 3.5z",
  focus: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M12 9v6M9 12h6",
  list: "M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  check: "M5 12l5 5 9-10",
  filter: "M3 5h18l-7 8v6l-4 2v-8z",
  cube: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12 4 7.5",
  chevron: "M9 6l6 6-6 6",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  sunset: "M17 18a5 5 0 0 0-10 0M12 9V2M4.2 10.2l1.4 1.4M1 18h2M21 18h2M18.4 11.6l1.4-1.4M23 22H1M8 6l4-4 4 4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8",
  "chevron-down": "M6 9l6 6 6-6",
  "chevron-left": "M15 6l-6 6 6 6",
  sort: "M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4",
  plus: "M12 5v14M5 12h14",
  more: "M12 6.5a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4M12 13.2a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4M12 19.9a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4",
  menu: "M4 7h16M4 12h16M4 17h16",
  table: "M3 5h18v14H3zM3 10h18M3 15h18M9 10v9",
  edit: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  mail: "M3 6h18v12H3zM3 7l9 6 9-6",
  phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2",
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6",
  "eye-off": "M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3 3.8M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2",
  upload: "M12 16V4M7 9l5-5 5 5M4 16v4h16v-4",
  image: "M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 9.5h.01",
  alert: "M12 3 2 20h20zM12 10v4M12 17h.01",
  refresh: "M20 11a8 8 0 0 0-14.6-4.4L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.4L20 16M20 20v-4h-4",
  key: "M15 9a3 3 0 1 0 0-.01M12.5 10.5 4 19v2h3v-2h2v-2h2l1.5-1.5M21 9a6 6 0 1 1-12 0 6 6 0 0 1 12 0",
  shield: "M12 3 4 6v6c0 5 3.4 8 8 9 4.6-1 8-4 8-9V6z",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v5l3 2",
  collapse: "M4 4h16v16H4zM9 4v16M15 10l-2 2 2 2",
  expand: "M4 4h16v16H4zM9 4v16M13 10l2 2-2 2",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  ruler: "M3 17 17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2",
  bed: "M3 19V6M3 15h18v4M3 11h7a3 3 0 0 1 3 3v1M21 15v-3a3 3 0 0 0-3-3h-5",
  bath: "M4 12h16v3a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM6 12V6a2 2 0 0 1 4 0M6 20l-1 2M18 20l1 2",
  tag: "M3 3h8l10 10-8 8L3 11zM7.5 7.5h.01",
  activity: "M3 12h4l3-8 4 16 3-8h4",
  undo: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  sparkle: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6",
};

export function Icon({ name, size }: { name: string; size?: number }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width={size} height={size} style={size ? { width: size, height: size } : undefined} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name] ?? ""} />
    </svg>
  );
}

/** Project wordmark: a lot-plan glyph (one parcel split into four) beside the name. */
export function Wordmark({ name, sub }: { name: string; sub?: string }) {
  return (
    <span className="wordmark">
      <svg viewBox="0 0 34 34" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 22 L14 5 L31 9 L28 29 L9 31 Z" />
        <path d="M14 5 L17 19 L28 29M3 22 L17 19 L9 31" />
      </svg>
      <span>
        <b>{name}</b>
        {sub && <small>{sub}</small>}
      </span>
    </span>
  );
}
