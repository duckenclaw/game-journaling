export {
  CATEGORY_LABELS,
  ENTITY_KIND_LABELS,
  ENTITY_KINDS,
  MECHANIC_CATEGORIES,
} from "../../src/content/categories";
import { CATEGORY_LABELS, MECHANIC_CATEGORIES, type MechanicCategory } from "../../src/content/categories";

/** Label for a mechanic category; uncategorized mechanics go under "Other". */
export function categoryLabel(category: string | null): string {
  return CATEGORY_LABELS[category as MechanicCategory] ?? "Other";
}

/** Group items by mechanic category in display order, "Other" last. */
export function groupByCategory<T extends { category: string | null }>(items: T[]): { label: string; items: T[] }[] {
  const order = [...MECHANIC_CATEGORIES, null];
  return order
    .map((c) => ({
      label: categoryLabel(c),
      items: items.filter((i) => (MECHANIC_CATEGORIES.includes(i.category as MechanicCategory) ? i.category : null) === c),
    }))
    .filter((g) => g.items.length);
}

/** Display order of library statuses; matches the game_status enum. */
export const STATUSES = ["finished", "playing", "played", "bought", "not started"] as const;

/** Rank for sorting by progress: finished first, backlog last; unknown statuses sink. */
export function statusRank(status: string | null): number {
  const i = STATUSES.indexOf(status as (typeof STATUSES)[number]);
  return i === -1 ? STATUSES.length : i;
}

export const STATUS_LABELS: Record<string, string> = {
  finished: "Finished",
  playing: "Playing",
  played: "Played",
  bought: "Owned",
  "not started": "Backlog",
};

export function humanize(slug: string): string {
  return slug.replace(/-/g, " ");
}

export function releaseYear(release: string | null): string | null {
  return release?.slice(0, 4) ?? null;
}

/** "19 Nov 2026" for a YYYY-MM-DD date. */
export function formatDay(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** "28 Dec 2026, 14:03 UTC" for a moment. The same on the server and in the browser. */
export function formatMoment(iso: string): string {
  const time = new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  return `${formatDay(iso.slice(0, 10))}, ${time} UTC`;
}

/** "45 min", "9.5 h", "1,204 h" for time actually played. Null when there is none. */
export function formatPlaytime(minutes: number | null | undefined): string | null {
  if (!minutes) return null;
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  return `${hours.toLocaleString("en-US", { maximumFractionDigits: hours < 10 ? 1 : 0 })} h`;
}

/** "~12 h", "~30 min" for a time-to-beat in hours. */
export function formatHours(hours: number | null | undefined): string | null {
  if (hours == null) return null;
  if (hours < 1) return `~${Math.round(hours * 60)} min`;
  return `~${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
}
