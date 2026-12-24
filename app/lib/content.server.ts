import { commitChanges, ensureFresh, readSyncState, refreshContent, type SyncState } from "../../src/content/refresh.js";
import { StagedIO } from "../../src/content/io.js";
import { githubConfig, type CommitAuthor } from "../../src/content/github.js";
import { invalidateLinkIndex } from "./db.server";

// Content operations for the server: every path that syncs also drops the cached link index,
// so new pages are linkable right away.

export { readSyncState, StagedIO, type SyncState };

export const githubEnabled = () => githubConfig() != null;

export async function refresh(options?: { allowMassDeletion?: boolean }): Promise<SyncState> {
  try {
    return await refreshContent(options);
  } finally {
    invalidateLinkIndex();
  }
}

/** Pull first if GitHub moved on, so admin edits build on the latest files. */
export async function freshen(knownSha?: string): Promise<void> {
  if (await ensureFresh(knownSha)) invalidateLinkIndex();
}

export async function commit(io: StagedIO, message: string, author: CommitAuthor | undefined) {
  try {
    return await commitChanges(io, message, author);
  } finally {
    invalidateLinkIndex();
  }
}
