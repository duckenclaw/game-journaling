import { assertHasPages } from "../content/io.js";
import type { SyncReport } from "./sync-engine.js";

/**
 * Sync lib/ into Postgres when DATABASE_URL is set. Generators call this after writing
 * markdown; without a database they still work and the next `npm run sync` catches up.
 */
export async function syncIfConfigured(): Promise<SyncReport | null> {
  if (!process.env.DATABASE_URL) {
    console.log("  DATABASE_URL not set, skipping DB sync (run `npm run sync` later).");
    return null;
  }
  assertHasPages();
  const { db, pool } = await import("../db/index.js");
  const { syncAll } = await import("./sync-engine.js");
  try {
    return await syncAll(db, process.env.WIKI_OWNER ?? "sen");
  } finally {
    await pool.end();
  }
}

/** One-line "created/updated" summary across all entity types. */
export function summarize(report: SyncReport): { created: number; updated: number } {
  const all = Object.values(report.counts);
  return {
    created: all.reduce((n, c) => n + c.created, 0),
    updated: all.reduce((n, c) => n + c.updated, 0),
  };
}
