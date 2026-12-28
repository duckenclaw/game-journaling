import { db } from "../../src/db/index.js";
import { googleCalendar, missingCalendarVariables } from "../../src/calendar/google.js";
import { applyReleases, planReleases, type ReleaseResult } from "../../src/calendar/releases.js";
import { fetchGamesByIds } from "../../src/igdb/client.js";
import { siteUrl } from "./auth.server";
import { getUser, OWNER } from "./db.server";

// The owner's release calendar: previewed and updated from /admin/calendar, and updated in the
// background when the list changes.

export const calendarReady = () => !missingCalendarVariables().length;

export interface CalendarRun extends ReleaseResult {
  at: string;
}

// In memory: the site runs as one replica, and the calendar page always asks Google itself.
let last: CalendarRun | null = null;
export const lastCalendarRun = () => last;

export async function previewReleases() {
  const owner = await getUser(OWNER);
  if (!owner) throw new Error("The list's owner doesn't exist yet; sync first");
  const calendar = googleCalendar();
  return { calendar, plan: await planReleases(db, owner.id, { calendar, fetchGames: fetchGamesByIds, siteUrl: siteUrl() }) };
}

// One update at a time, so two never add the same event.
let queue: Promise<unknown> = Promise.resolve();

/** Updates the calendar. `restore` says which events deleted by hand to put back. */
export function updateCalendar(restore: (slug: string | null) => boolean = () => false): Promise<CalendarRun> {
  const run = queue.then(async () => {
    const at = () => new Date().toISOString();
    try {
      const { calendar, plan } = await previewReleases();
      const result = await applyReleases(calendar, [...plan.changes, ...plan.deleted.filter((c) => restore(c.slug))]);
      last = { ...result, at: at() };
    } catch (err) {
      last = { added: 0, updated: 0, removed: 0, errors: [err instanceof Error ? err.message : String(err)], at: at() };
    }
    if (last.errors.length) console.error(`[calendar] ${last.errors.join("; ")}`);
    return last;
  });
  queue = run;
  return run;
}

let waiting: Set<string> | null = null;

/**
 * Call after the list changed. Runs in the background, so saving never waits for Google or fails
 * because of it. `added` is a game just put in the backlog, whose event comes back even if it was
 * deleted before.
 */
export function listChanged(added?: string): void {
  if (!calendarReady()) return;
  if (!waiting) {
    const mine = (waiting = new Set<string>());
    // Changes made while another update runs join this one.
    void queue.then(() => {
      waiting = null;
      return updateCalendar((slug) => slug != null && mine.has(slug));
    });
  }
  if (added) waiting.add(added);
}
