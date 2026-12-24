import "dotenv/config";
import fs from "node:fs";
import { db, pool } from "../db/index.js";
import { restoreList } from "./entries.js";

// npm run list:restore -- my-list.json    (a JSON export from /admin)

const file = process.argv[2];
if (!file) {
  console.error("Usage: npm run list:restore -- <export.json>");
  process.exit(1);
}
try {
  const { restored, missing } = await restoreList(db, JSON.parse(fs.readFileSync(file, "utf-8")));
  console.log(`Restored ${restored} entries.`);
  if (missing.length) {
    console.log(`No page for ${missing.length}: ${missing.join(", ")}`);
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}
