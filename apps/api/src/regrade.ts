// Puts the demo subdivision's lots on the hillside pad levels used by the seed, without wiping anything:
// statuses, prices, inquiries and edits stay as they are. Only the demo project is touched.
// Run with: npm run regrade -w apps/api
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { padElevation, type P } from "./layout.js";

const prisma = new PrismaClient();
const DEMO_PROJECT = "Sunrise Hills";

async function main() {
  const lots = await prisma.lot.findMany({ where: { block: { project: { name: DEMO_PROJECT } } }, select: { id: true, lotNumber: true, polygon: true, elevation: true } });
  let changed = 0;
  for (const lot of lots) {
    const poly = JSON.parse(lot.polygon) as P[];
    const e = padElevation(poly);
    if (e === lot.elevation) continue;
    await prisma.lot.update({ where: { id: lot.id }, data: { elevation: e } });
    changed++;
  }
  console.log(`Regraded ${changed} of ${lots.length} lots in "${DEMO_PROJECT}".`);
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
