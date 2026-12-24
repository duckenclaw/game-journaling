import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SyncOptions, SyncReport } from "../sync/sync-engine.js";
import { commitFiles, downloadContent, githubConfig, remoteHeadSha } from "./github.js";
import { contentRoot, EditConflictError, fsIO, type StagedIO } from "./io.js";

// Keeps the database in step with the content: pull lib/ from GitHub (when configured) and
// sync. Runs at boot (CLI below), from the GitHub webhook, and after admin commits.
//
//   tsx src/content/refresh.ts      pull + sync once, then exit (used by `npm start`)

export interface SyncState {
  sha: string | null;
  at: string;
  counts: Record<string, { created: number; updated: number; unchanged: number; deleted: number }>;
  warnings: string[];
  errors: string[];
}

const STATE_FILE = ".sync-state.json";

export function readSyncState(root = contentRoot()): SyncState | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, STATE_FILE), "utf-8")) as SyncState;
  } catch {
    return null;
  }
}

function writeSyncState(root: string, sha: string | null, report: SyncReport): SyncState {
  const state: SyncState = {
    sha,
    at: new Date().toISOString(),
    counts: report.counts,
    warnings: report.warnings,
    errors: report.errors,
  };
  fs.writeFileSync(path.join(root, STATE_FILE), JSON.stringify(state, null, 2));
  return state;
}

// One refresh or commit at a time: a sync must never read a lib/ that is being swapped.
let queue: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

async function sync(root: string, sha: string | null, options?: SyncOptions): Promise<SyncState> {
  // A sync makes the database match the files, so an empty or missing lib/ would delete
  // everything. Refuse rather than wipe the wiki.
  const games = path.join(root, "lib/games");
  if (!fs.existsSync(games) || !fs.readdirSync(games).some((f) => f.endsWith(".md"))) {
    throw new Error(`No game files under ${games}; not syncing`);
  }
  const [{ db }, { syncAll }] = await Promise.all([import("../db/index.js"), import("../sync/sync-engine.js")]);
  const report = await syncAll(db, process.env.WIKI_OWNER ?? "sen", root, options);
  return writeSyncState(root, sha, report);
}

/** Pull lib/ from GitHub if configured (else use what's on disk), then sync. */
export function refreshContent(options?: SyncOptions): Promise<SyncState> {
  return withLock(async () => {
    const root = contentRoot();
    const cfg = githubConfig();
    let sha: string | null = null;
    if (cfg) {
      try {
        sha = await downloadContent(cfg, root);
      } catch (err) {
        console.error(`[content] GitHub download failed, using content on disk: ${err}`);
        seedFromImage(root);
      }
    }
    return sync(root, sha, options);
  });
}

/**
 * The deploy image contains lib/ as of the build. If CONTENT_DIR is somewhere else and still
 * empty (first boot with GitHub down), start from that copy instead of nothing.
 */
function seedFromImage(root: string): void {
  const bundled = path.resolve("lib");
  const target = path.join(root, "lib");
  if (fs.existsSync(target) || path.resolve(target) === bundled || !fs.existsSync(bundled)) return;
  fs.cpSync(bundled, target, { recursive: true });
}

/** Refresh only when GitHub has commits the last sync didn't see. Returns whether it did. */
export async function ensureFresh(knownSha?: string): Promise<boolean> {
  const cfg = githubConfig();
  if (!cfg) return false;
  const head = knownSha ?? (await remoteHeadSha(cfg));
  if (head === readSyncState()?.sha) return false;
  await refreshContent();
  return true;
}

/**
 * Apply staged changes: write them to the local content, commit them to GitHub when configured
 * (one commit), and sync so the site shows them right away. The webhook for our own commit
 * then finds nothing new.
 */
export function commitChanges(io: StagedIO, message: string): Promise<{ sha: string | null; files: string[]; state: SyncState | null }> {
  return withLock(async () => {
    const files = io.files();
    if (!files.length) return { sha: null, files: [], state: null };

    const cfg = githubConfig();
    const disk = fsIO(io.root);
    if (!cfg) {
      const changed = files.filter((f) => disk.read(f.path) !== f.base);
      if (changed.length) throw new EditConflictError(changed.map((f) => f.path));
    }
    const sha = cfg ? await commitFiles(cfg, files, message) : null;

    for (const f of files) disk.write(f.path, f.content);

    const state = await sync(io.root, sha ?? readSyncState(io.root)?.sha ?? null);
    return { sha, files: files.map((f) => f.path), state };
  });
}

// ── CLI ──

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const state = await refreshContent();
    const changed = Object.values(state.counts).reduce((n, c) => n + c.created + c.updated + c.deleted, 0);
    console.log(
      `[content] synced${state.sha ? ` ${state.sha.slice(0, 7)}` : " local content"}: ${changed} changes, ` +
        `${state.warnings.length} warnings, ${state.errors.length} errors`,
    );
  } catch (err) {
    // Serve the site anyway: the database still holds the last good sync.
    console.error(`[content] refresh failed: ${err}`);
  }
  const { pool } = await import("../db/index.js");
  await pool.end().catch(() => {});
}
