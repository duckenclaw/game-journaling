import assert from "node:assert/strict";
import { test } from "node:test";
import { libraryStats } from "../app/lib/stats.js";

const game = (slug: string, status: string, minutesPlayed: number | null, hours: number | null) => ({
  slug, title: slug, status, minutesPlayed, hours, platform: "PC", genres: ["RPG"], developers: [], publishers: [],
});

test("stats use Steam hours, then the estimate, and only for finished games", () => {
  const stats = libraryStats([
    game("Both", "finished", 600, 40),
    game("Estimate", "finished", null, 25),
    game("Zero", "finished", 0, 5),
    game("Neither", "finished", null, null),
    game("Dropped", "played", 120, 90),
    game("Backlog", "not started", null, 100),
  ]);
  assert.deepEqual([stats.finished, stats.timed, stats.hours, stats.hoursPlayed], [4, 3, 40, 42]);
  assert.deepEqual(stats.byGenre, [{ name: "RPG", games: 4, hours: 40 }]);
  assert.deepEqual(stats.mostPlayed.map((g) => [g.slug, g.hours, g.estimated]), [
    ["Estimate", 25, true],
    ["Both", 10, false],
    ["Zero", 5, true],
    ["Dropped", 2, false],
  ]);
});
