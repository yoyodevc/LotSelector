// Redraws the files of the three demo houses in uploads/ (cottage, family, villa). The database is not touched and no
// other file is changed, so it is safe on an installation that already has its own data.
// Run with: npm run refresh-models -w apps/api
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEMO_HOUSES, writeDemoHouses } from "./demo-houses.js";

writeDemoHouses(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../uploads"));
console.log(`Redrew ${DEMO_HOUSES.length} demo houses in uploads/: ${DEMO_HOUSES.map((d) => d.name).join(", ")}.`);
