import { Link } from "react-router";
import type { Route } from "./+types/mechanics";
import { ArticleHeader } from "../components/wiki";
import { getMechanics } from "../lib/db.server";
import { CATEGORY_LABELS, categoryLabel, MECHANIC_CATEGORIES } from "../lib/format";

export async function loader({ request }: Route.LoaderArgs) {
  const params = new URL(request.url).searchParams;
  const tag = params.get("tag") ?? "";
  const category = params.get("category") ?? "";
  const unwritten = params.get("unwritten") === "1";
  const all = await getMechanics();

  const subcategories = MECHANIC_CATEGORIES.map((c) => ({
    value: c,
    label: CATEGORY_LABELS[c],
    count: all.filter((m) => m.category === c).length,
  })).filter((c) => c.count);
  const tags = [...new Set(all.flatMap((m) => m.tags))].sort();

  const pages = all
    .filter(
      (m) =>
        (!tag || m.tags.includes(tag)) &&
        (!category || m.category === category) &&
        (!unwritten || !m.written),
    )
    .map((m) => ({ slug: m.slug, title: m.title, written: m.written, gameCount: m.gameCount }));

  // Alphabetical sections, as on a category page.
  const letters = new Map<string, typeof pages>();
  for (const p of pages) {
    const letter = /[a-z]/i.test(p.title[0]) ? p.title[0].toUpperCase() : "#";
    letters.set(letter, [...(letters.get(letter) ?? []), p]);
  }

  const title = category
    ? `${categoryLabel(category)} mechanics`
    : tag
      ? `Mechanics tagged “${tag}”`
      : unwritten
        ? "Mechanics to write"
        : "Mechanics";

  return {
    title,
    filtered: !!(tag || category || unwritten),
    subcategories,
    tags,
    tag,
    category,
    total: pages.length,
    unwrittenCount: all.filter((m) => !m.written).length,
    groups: [...letters].map(([letter, items]) => ({ letter, items })),
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: `${loaderData?.title ?? "Mechanics"} · duckenclaw wiki` },
    { name: "description", content: "Game mechanics, and how different games use them." },
  ];
}

export default function Mechanics({ loaderData }: Route.ComponentProps) {
  const { title, filtered, subcategories, tags, tag, category, total, unwrittenCount, groups } = loaderData;
  return (
    <article className="article">
      <ArticleHeader
        title={title}
        crumbs={filtered ? [{ label: "Mechanics", to: "/mechanics" }] : []}
        kicker="Category page"
      />

      <p className="lead">
        Each mechanic page defines the idea once, then collects notes on how individual games use it. Red links are
        mechanics a game mentions that have no article yet.
      </p>

      {!category && !tag && (
        <section>
          <h2>Subcategories</h2>
          <p className="muted small">This category has {subcategories.length} subcategories.</p>
          <ul className="category-columns compact">
            {subcategories.map((c) => (
              <li key={c.value}>
                <Link to={`?category=${c.value}`}>{c.label}</Link> <span className="muted">({c.count})</span>
              </li>
            ))}
            {unwrittenCount > 0 && (
              <li>
                <Link to="?unwritten=1" className="new">
                  Mechanics to write
                </Link>{" "}
                <span className="muted">({unwrittenCount})</span>
              </li>
            )}
          </ul>
        </section>
      )}

      <section>
        <h2>Pages in this category</h2>
        <p className="muted small">
          The following {total} page{total === 1 ? " is" : "s are"} in this category.
        </p>
        {groups.length ? (
          <div className="category-columns">
            {groups.map((g) => (
              <div key={g.letter} className="category-group">
                <h3>{g.letter}</h3>
                <ul>
                  {g.items.map((m) => (
                    <li key={m.slug}>
                      <Link to={`/mechanics/${m.slug}`} className={m.written ? undefined : "new"}>
                        {m.title}
                      </Link>
                      {m.gameCount > 1 && <span className="muted small"> ({m.gameCount} games)</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">No mechanics here yet.</p>
        )}
      </section>

      {tags.length > 0 && (
        <div className="catlinks">
          Tags:{" "}
          <ul>
            {tags.map((t) => (
              <li key={t}>
                <Link to={tag === t ? "/mechanics" : `/mechanics?tag=${encodeURIComponent(t)}`} aria-current={tag === t ? "page" : undefined}>
                  {t}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {category && (
        <p className="small">
          <Link to="/mechanics">← All mechanics</Link>
        </p>
      )}
    </article>
  );
}
