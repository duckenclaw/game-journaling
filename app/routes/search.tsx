import { Link, redirect } from "react-router";
import type { Route } from "./+types/search";
import { ArticleHeader } from "../components/wiki";
import { getUser, OWNER, search } from "../lib/db.server";
import { categoryLabel } from "../lib/format";

const KIND_LABELS = { mechanic: "Mechanics", entity: "Enemies and objects", game: "Games" } as const;

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  if (!q) return { q, groups: [], total: 0 };

  const owner = await getUser(OWNER);
  const hits = await search(q, owner?.id ?? null);

  // Like a wiki's "Go": a single exact title match opens that page directly.
  const exact = hits.filter((h) => h.exact);
  if (exact.length === 1 && url.searchParams.get("fulltext") !== "1") throw redirect(exact[0].href);

  const groups = (["mechanic", "entity", "game"] as const)
    .map((kind) => ({
      kind,
      label: KIND_LABELS[kind],
      hits: hits
        .filter((h) => h.kind === kind)
        .map((h) => ({ ...h, context: h.kind === "mechanic" && h.context ? categoryLabel(h.context) : h.context })),
    }))
    .filter((g) => g.hits.length);

  return { q, groups, total: hits.length };
}

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: loaderData?.q ? `Search results for “${loaderData.q}” · duckenclaw wiki` : "Search · duckenclaw wiki" },
    { name: "robots", content: "noindex" },
  ];
}

export default function Search({ loaderData }: Route.ComponentProps) {
  const { q, groups, total } = loaderData;
  return (
    <article className="article">
      <ArticleHeader title="Search results" />
      {!q ? (
        <p>Type a game, mechanic or enemy name into the search box at the top of the page.</p>
      ) : total === 0 ? (
        <p>
          There were no results matching “<b>{q}</b>”. Try a shorter word, or browse <Link to="/mechanics">all mechanics</Link>.
        </p>
      ) : (
        <>
          <p className="muted">
            {total} result{total === 1 ? "" : "s"} for “<b>{q}</b>”.
          </p>
          {groups.map((g) => (
            <section key={g.kind}>
              <h2>{g.label}</h2>
              <ul className="search-results">
                {g.hits.map((h) => (
                  <li key={h.href}>
                    <Link to={h.href}>{h.title}</Link>
                    {h.context && <span className="muted small"> · {h.context}</span>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </article>
  );
}
