import { useMemo, useState } from "react";
import { formatPrice, type Block } from "../api";
import { useStore, lotMatches, lotDims, fmtM } from "../store";

type Key = "lot" | "block" | "area" | "price" | "status";

/** Table of every lot, kept in sync with the 3D selection. The keyboard path into the site plan. */
export function LotList({ blocks }: { blocks: Block[] }) {
  const filters = useStore((s) => s.filters);
  const selectedId = useStore((s) => s.selectedId);
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>({ key: "lot", dir: 1 });

  const rows = useMemo(() => {
    const all = blocks.flatMap((b) => b.lots.map((l) => ({ ...l, block: b.name, dims: lotDims(l.polygon), match: lotMatches(l, filters) })));
    const val = (r: (typeof all)[number]) =>
      sort.key === "lot" ? r.lotNumber : sort.key === "block" ? r.block : sort.key === "area" ? r.areaSqm : sort.key === "price" ? r.price : r.status;
    return all.sort((a, b) => {
      if (a.match !== b.match) return a.match ? -1 : 1; // matching lots first
      const x = val(a), y = val(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [blocks, filters, sort]);

  const head = (key: Key, label: string, right = false) => (
    <th className={right ? "r" : ""} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button onClick={() => setSort({ key, dir: sort.key === key ? (-sort.dir as 1 | -1) : 1 })}>
        {label}{sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
      </button>
    </th>
  );

  return (
    <div className="listview">
      <div className="inner">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>{head("lot", "Lot")}{head("block", "Block")}<th>Frontage × depth</th>{head("area", "Area", true)}{head("price", "Price", true)}{head("status", "Status")}</tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.id}
                  tabIndex={0}
                  aria-selected={selectedId === r.id}
                  className={r.match ? "" : "dim-row"}
                  onClick={() => useStore.getState().select(r.id)}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), useStore.getState().select(r.id))}
                >
                  <td className="mono">{r.lotNumber}</td>
                  <td>{r.block}</td>
                  <td className="mono num">{fmtM(r.dims.frontage)} × {fmtM(r.dims.depth)}</td>
                  <td className="r num">{r.areaSqm.toLocaleString()} sqm</td>
                  <td className="r num">{formatPrice(r.price)}</td>
                  <td><span className={`status ${r.status}`}><span className={`swatch ${r.status}`} aria-hidden="true" />{r.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
