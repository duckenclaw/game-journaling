import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod/v4";
import type { Database } from "../db/index.js";
import * as t from "../db/schema.js";

// People's game lists. They exist only in the database (sync never changes an entry), so every
// write to them goes through here.

export type EntryInput = {
  status: t.GameStatus | null;
  platform: string | null;
  reviewMd: string | null;
  notesMd: string | null;
};

export class StaleEntryError extends Error {
  constructor() {
    super("This entry was changed somewhere else after you opened it, so nothing was saved. Copy your text, reload and try again.");
  }
}

const text = (v: string | null | undefined) => v?.replace(/\r\n?/g, "\n").trimEnd() || null;

const entryAt = (userId: number, gameId: number) =>
  and(eq(t.libraryEntries.userId, userId), eq(t.libraryEntries.gameId, gameId));

/** A game and someone's entry for it. `version` identifies what an editor was opened on. */
export async function getEntry(db: Database, userId: number, slug: string) {
  const [row] = await db
    .select({ game: { id: t.games.id, slug: t.games.slug, title: t.games.title }, entry: t.libraryEntries })
    .from(t.games)
    .leftJoin(t.libraryEntries, and(eq(t.libraryEntries.gameId, t.games.id), eq(t.libraryEntries.userId, userId)))
    .where(eq(t.games.slug, slug));
  return row ? { ...row, version: row.entry?.updatedAt.toISOString() ?? "" } : null;
}

/** Save a whole entry, unless it changed since `version`. */
export async function saveEntry(db: Database, userId: number, gameId: number, input: EntryInput, version: string): Promise<void> {
  const values = {
    status: input.status,
    platform: input.platform?.trim() || null,
    reviewMd: text(input.reviewMd),
    notesMd: text(input.notesMd),
  };
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(t.libraryEntries).where(entryAt(userId, gameId)).for("update");
    if ((current?.updatedAt.toISOString() ?? "") !== version) throw new StaleEntryError();
    if (current) {
      await tx.update(t.libraryEntries).set({ ...values, updatedAt: new Date() }).where(entryAt(userId, gameId));
    } else {
      const added = await tx.insert(t.libraryEntries).values({ userId, gameId, ...values }).onConflictDoNothing().returning();
      if (!added.length) throw new StaleEntryError();
    }
  });
}

/** Set only the given fields, adding the game to the list if needed; the review and notes stay. */
export async function setEntryFields(
  db: Database,
  userId: number,
  gameId: number,
  fields: Partial<Pick<EntryInput, "status" | "platform">>,
): Promise<void> {
  await db
    .insert(t.libraryEntries)
    .values({ userId, gameId, ...fields })
    .onConflictDoUpdate({ target: [t.libraryEntries.userId, t.libraryEntries.gameId], set: { ...fields, updatedAt: new Date() } });
}

export async function removeEntry(db: Database, userId: number, gameId: number): Promise<void> {
  await db.delete(t.libraryEntries).where(entryAt(userId, gameId));
}

// ── Export and restore ──

const exportSchema = z.object({
  user: z.string(),
  exportedAt: z.string(),
  entries: z.array(
    z.object({
      game: z.string(),
      title: z.string(),
      igdbId: z.number().nullable(),
      bggId: z.number().nullable(),
      status: z.enum(t.gameStatus.enumValues).nullable(),
      platform: z.string().nullable(),
      minutesPlayed: z.number().int().nullish(), // missing in exports from before Steam times
      reviewMd: z.string().nullable(),
      notesMd: z.string().nullable(),
      updatedAt: z.string(),
    }),
  ),
});
export type ListExport = z.output<typeof exportSchema>;

export async function exportList(db: Database, handle: string): Promise<ListExport> {
  const rows = await db
    .select({
      game: t.games.slug,
      title: t.games.title,
      igdbId: t.games.igdbId,
      bggId: t.games.bggId,
      status: t.libraryEntries.status,
      platform: t.libraryEntries.platform,
      minutesPlayed: t.libraryEntries.minutesPlayed,
      reviewMd: t.libraryEntries.reviewMd,
      notesMd: t.libraryEntries.notesMd,
      updatedAt: t.libraryEntries.updatedAt,
    })
    .from(t.libraryEntries)
    .innerJoin(t.users, eq(t.users.id, t.libraryEntries.userId))
    .innerJoin(t.games, eq(t.games.id, t.libraryEntries.gameId))
    .where(eq(t.users.handle, handle))
    .orderBy(asc(sql`lower(${t.games.title})`), asc(t.games.slug));
  return {
    user: handle,
    exportedAt: new Date().toISOString(),
    entries: rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() })),
  };
}

/** The list as one readable markdown document. */
export function listToMarkdown(list: ListExport): string {
  const games = list.entries.map((e) =>
    [
      `## ${e.title}`,
      `Status: ${e.status ?? "none"}${e.platform ? ` · ${e.platform}` : ""}${e.minutesPlayed ? ` · ${(e.minutesPlayed / 60).toFixed(1)} h on Steam` : ""}`,
      e.reviewMd && `### Review\n${e.reviewMd}`,
      e.notesMd && `### Notes\n${e.notesMd}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
  );
  return `# Game list of ${list.user}\n\nExported ${list.exportedAt.slice(0, 10)}, ${list.entries.length} games.\n\n${games.join("\n\n")}\n`;
}

/**
 * Put an exported list back: every entry in the file replaces the one in the database, entries
 * that aren't in the file stay. Games are found by name, old name, or IGDB/BGG id. All or nothing.
 */
export async function restoreList(db: Database, raw: unknown): Promise<{ restored: number; missing: string[] }> {
  const list = exportSchema.parse(raw);
  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(t.users)
      .values({ handle: list.user })
      .onConflictDoUpdate({ target: t.users.handle, set: { handle: list.user } })
      .returning({ id: t.users.id });
    const games = await tx
      .select({ id: t.games.id, slug: t.games.slug, former: t.games.formerNames, igdbId: t.games.igdbId, bggId: t.games.bggId })
      .from(t.games);
    const missing: string[] = [];
    for (const e of list.entries) {
      const game =
        games.find((g) => g.slug === e.game) ??
        games.find((g) => g.former.includes(e.game)) ??
        games.find((g) => (e.igdbId != null && g.igdbId === e.igdbId) || (e.bggId != null && g.bggId === e.bggId));
      if (!game) {
        missing.push(e.game);
        continue;
      }
      const values = { status: e.status, platform: e.platform, minutesPlayed: e.minutesPlayed, reviewMd: e.reviewMd, notesMd: e.notesMd, updatedAt: new Date(e.updatedAt) };
      await tx
        .insert(t.libraryEntries)
        .values({ userId: user.id, gameId: game.id, ...values })
        .onConflictDoUpdate({ target: [t.libraryEntries.userId, t.libraryEntries.gameId], set: values });
    }
    return { restored: list.entries.length - missing.length, missing };
  });
}
