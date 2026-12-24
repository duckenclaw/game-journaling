import "dotenv/config";
import { assertHasPages } from "../content/io.js";
import { db, pool } from "../db/index.js";
import { syncAll, type EntityCounts } from "./sync-engine.js";

const OWNER = process.env.WIKI_OWNER ?? "sen";

console.log("=== Game Journaling Sync ===");
console.log(`Owner: ${OWNER}\n`);

try {
  assertHasPages();
} catch (err) {
  console.error(`Sync failed: ${(err as Error).message}`);
  process.exit(1);
}

const report = await syncAll(db, OWNER, undefined, {
  allowMassDeletion: process.argv.includes("--allow-deletions"),
}).catch((err: Error) => {
  console.error(`Sync failed: ${err.message}`);
  process.exit(1);
});
await pool.end();

// ── Print results ─────────────────────────────

const fmt = (c: EntityCounts) =>
  `+${c.created} ~${c.updated} =${c.unchanged}` + (c.deleted ? ` -${c.deleted}` : "");

console.log("\n=== Sync Complete ===  (+created ~updated =unchanged -deleted)\n");
for (const [type, counts] of Object.entries(report.counts)) {
  console.log(`  ${type.padEnd(10)} ${fmt(counts)}`);
}

if (report.changes.length > 0) {
  console.log(`\n  Changes (${report.changes.length}):`);
  for (const c of report.changes.slice(0, 50)) {
    console.log(`    [${c.entityType}] ${c.entity}: ${c.fields.join(", ")}`);
  }
  if (report.changes.length > 50) console.log(`    …and ${report.changes.length - 50} more`);
}

if (report.warnings.length > 0) {
  console.log(`\n  Warnings (${report.warnings.length}):`);
  for (const w of report.warnings) console.log(`    ${w}`);
}

if (report.errors.length > 0) {
  console.log(`\n  Errors (${report.errors.length}):`);
  for (const err of report.errors) console.log(`    ${err}`);
  process.exitCode = 1;
}

console.log();
