import { and, asc, eq, gte } from "drizzle-orm";
import type { Database } from "../db/index.js";
import * as t from "../db/schema.js";
import { resolveReleasePrecision } from "../igdb/release-precision.js";
import type { IgdbGame } from "../igdb/types.js";
import type { CalendarEvent, ReleaseCalendar } from "./google.js";

// Keeps a calendar in step with someone's backlog: one all-day event for each game that isn't out yet.
// An event's id is made from the game's IGDB id, so the calendar itself remembers what was added.
// Events with any other id were made by a person and are left alone.

const EVENT_ID = /^gamerelease(\d+)$/; // Google allows only 0-9 and a-v
const eventId = (igdbId: number) => `gamerelease${igdbId}`;

export interface ReleaseChange {
  action: "add" | "update" | "remove";
  id: string;
  title: string;
  /** The game's page; null when it isn't on the list any more. */
  slug: string | null;
  from: string | null;
  to: string | null;
  /** To write; missing for a removal. */
  event?: CalendarEvent;
}

interface Listed {
  slug: string;
  title: string;
}

export interface ReleasePlan {
  changes: ReleaseChange[];
  /** Already right, soonest first. */
  scheduled: (Listed & { summary: string; date: string })[];
  /** Deleted in the calendar by hand; only added again when asked. */
  deleted: ReleaseChange[];
  /** In the backlog and not out, but without a date. */
  undated: Listed[];
  /** IGDB didn't answer for these, so their events stay as they are. */
  unknown: Listed[];
}

export const today = () => new Date().toISOString().slice(0, 10);

/** A month, quarter or year is stored as its last day, so the title has to say that it isn't a real date. */
export function releaseTitle(title: string, precision: string | null, human: string | null): string {
  if (!precision || precision === "day") return title;
  return human ? `${title} (${human}, date TBA)` : `${title} (date TBA)`;
}

export async function planReleases(
  db: Database,
  userId: number,
  sources: {
    calendar: Pick<ReleaseCalendar, "list">;
    fetchGames: (ids: number[]) => Promise<IgdbGame[]>;
    siteUrl: string;
    now?: string;
  },
): Promise<ReleasePlan> {
  const now = sources.now ?? today();
  const list = await db
    .select({ slug: t.games.slug, title: t.games.title, igdbId: t.games.igdbId, status: t.libraryEntries.status })
    .from(t.libraryEntries)
    .innerJoin(t.games, eq(t.games.id, t.libraryEntries.gameId))
    .where(eq(t.libraryEntries.userId, userId))
    .orderBy(asc(t.games.title));
  // An empty list is far more likely a database problem than a wish to clear the calendar.
  if (!list.length) throw new Error("The game list is empty, so the calendar was left alone");

  const events = new Map((await sources.calendar.list()).filter((e) => EVENT_ID.test(e.id)).map((e) => [e.id, e]));
  const isLive = (igdbId: number) => events.get(eventId(igdbId))?.deleted === false;
  const listed = list.flatMap((g) => (g.igdbId ? [{ ...g, igdbId: g.igdbId }] : []));
  // Bought before it's out: the event stays, though only a backlog game gets a new one.
  const wanted = listed.filter((g) => g.status === "not started" || isLive(g.igdbId));
  const igdb = new Map((wanted.length ? await sources.fetchGames(wanted.map((g) => g.igdbId)) : []).map((g) => [g.id, g]));

  const plan: ReleasePlan = { changes: [], scheduled: [], deleted: [], undated: [], unknown: [] };
  for (const { slug, title, igdbId } of wanted) {
    const game = igdb.get(igdbId);
    if (!game) {
      plan.unknown.push({ slug, title });
      continue;
    }
    const { precision, human } = resolveReleasePrecision(game);
    const date = game.first_release_date && precision !== "tba" ? new Date(game.first_release_date * 1000).toISOString().slice(0, 10) : null;
    if (!date) plan.undated.push({ slug, title });

    const id = eventId(igdbId);
    const current = events.get(id);
    const from = current?.date ?? null;
    const event = date && { id, date, summary: releaseTitle(title, precision, human), description: `${sources.siteUrl}/games/${encodeURIComponent(slug)}` };

    if (current && !current.deleted) {
      const past = from != null && from < now;
      if (!event) {
        if (!past) plan.changes.push({ action: "remove", id, title, slug, from, to: null });
      } else if (past && event.date < now) {
        // Out, and stays in the calendar the way it was.
      } else if (event.date !== from || event.summary !== current.summary || event.description !== current.description) {
        plan.changes.push({ action: "update", id, title, slug, from, to: event.date, event });
      } else {
        plan.scheduled.push({ slug, title, summary: event.summary, date: event.date });
      }
    } else if (event && event.date >= now) {
      const change: ReleaseChange = { action: "add", id, title, slug, from: null, to: event.date, event };
      (current ? plan.deleted : plan.changes).push(change);
    }
  }

  const onList = new Set(listed.map((g) => eventId(g.igdbId)));
  for (const e of events.values()) {
    if (!e.deleted && !onList.has(e.id) && e.date && e.date >= now) {
      plan.changes.push({ action: "remove", id: e.id, title: e.summary || e.id, slug: null, from: e.date, to: null });
    }
  }

  const byDate = (a: ReleaseChange, b: ReleaseChange) => (a.to ?? a.from ?? "").localeCompare(b.to ?? b.from ?? "");
  plan.changes.sort(byDate);
  plan.deleted.sort(byDate);
  plan.scheduled.sort((a, b) => a.date.localeCompare(b.date));
  return plan;
}

export interface ReleaseResult {
  added: number;
  updated: number;
  removed: number;
  errors: string[];
}

/** Makes the changes one by one; one that fails doesn't stop the others. */
export async function applyReleases(calendar: ReleaseCalendar, changes: ReleaseChange[]): Promise<ReleaseResult> {
  const result: ReleaseResult = { added: 0, updated: 0, removed: 0, errors: [] };
  for (const c of changes) {
    try {
      if (c.action === "remove") {
        await calendar.remove(c.id);
        result.removed++;
      } else if (c.action === "add") {
        await calendar.add(c.event!);
        result.added++;
      } else {
        await calendar.update(c.event!);
        result.updated++;
      }
    } catch (err) {
      result.errors.push(`${c.title}: ${err instanceof Error ? err.message : err}`);
    }
  }
  return result;
}

/** The backlog's coming releases by the dates on the pages, without asking IGDB or Google. */
export async function upcomingReleases(db: Database, userId: number, now = today()) {
  const rows = await db
    .select({ slug: t.games.slug, title: t.games.title, date: t.games.release, precision: t.games.releasePrecision, human: t.games.releaseHuman })
    .from(t.libraryEntries)
    .innerJoin(t.games, eq(t.games.id, t.libraryEntries.gameId))
    .where(and(eq(t.libraryEntries.userId, userId), eq(t.libraryEntries.status, "not started"), gte(t.games.release, now)))
    .orderBy(asc(t.games.release), asc(t.games.title));
  return rows.map(({ slug, title, date, precision, human }) => ({ slug, title, date: date!, vague: precision && precision !== "day" ? (human ?? "date TBA") : null }));
}
