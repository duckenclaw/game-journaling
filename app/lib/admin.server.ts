import { asc, sql } from "drizzle-orm";
import { db } from "../../src/db/index.js";
import * as t from "../../src/db/schema.js";

// Pick-lists for the admin forms.

export async function getPickLists() {
  const [games, mechanics, entities] = await Promise.all([
    db.select({ slug: t.games.slug, title: t.games.title }).from(t.games).orderBy(asc(sql`lower(${t.games.title})`)),
    db
      .select({ slug: t.mechanics.slug, title: t.mechanics.title, category: t.mechanics.category })
      .from(t.mechanics)
      .orderBy(asc(sql`lower(${t.mechanics.title})`)),
    db.select({ slug: t.entities.slug, title: t.entities.title }).from(t.entities).orderBy(asc(t.entities.slug)),
  ]);
  return { games, mechanics, entities };
}
