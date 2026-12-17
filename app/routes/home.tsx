import { Link } from "react-router";
import type { Route } from "./+types/home";
import { Cover } from "../components/Cover";
import { GameCard } from "../components/GameCard";
import { getMechanics, getOverview, getUser, OWNER } from "../lib/db.server";
import { CATEGORY_LABELS, MECHANIC_CATEGORIES, STATUS_LABELS, STATUSES } from "../lib/format";
import { plainExcerpt } from "../lib/markdown.server";

export async function loader() {
  const owner = await getUser(OWNER);
  if (!owner) throw new Response("Owner not seeded; run `npm run sync`", { status: 500 });
  const [{ statusCounts, playing, recent }, mechanics] = await Promise.all([getOverview(owner.id), getMechanics()]);
  const counts = Object.fromEntries(statusCounts.map((c) => [c.status ?? "", c.n]));
  const written = mechanics.filter((m) => m.written);

  // Featured: the most recently edited mechanic that has a definition and covers more than one game,
  // falling back to the most recent one with a definition.
  const withDefinition = written.filter((m) => m.definitionMd).sort((a, b) => +b.updatedAt - +a.updatedAt);
  const featured = withDefinition.find((m) => m.gameCount > 1) ?? withDefinition[0] ?? null;

  return {
    owner: owner.handle,
    counts,
    gameCount: Object.values(counts).reduce((a, b) => a + b, 0),
    articleCount: written.length,
    playing,
    recent,
    featured: featured && {
      slug: featured.slug,
      title: featured.title,
      excerpt: plainExcerpt(featured.definitionMd, 400),
      gameCount: featured.gameCount,
    },
    categoryCounts: MECHANIC_CATEGORIES.map((c) => ({
      value: c,
      label: CATEGORY_LABELS[c],
      count: written.filter((m) => m.category === c).length,
    })),
  };
}

export function meta() {
  return [
    { title: "duckenclaw wiki · the game mechanics wiki" },
    {
      name: "description",
      content: "My wiki of game mechanics: how games use them, written after I've played them, plus every game I've played or plan to play.",
    },
  ];
}

export default function Home({ loaderData }: Route.ComponentProps) {
  const { owner, counts, gameCount, articleCount, playing, recent, featured, categoryCounts } = loaderData;
  const library = `/u/${owner}`;

  return (
    <article className="article mainpage">
      <h1 className="visually-hidden">Main page</h1>
      <div className="welcome">
        <p className="welcome-title">
          Welcome to <b>duckenclaw wiki</b>
        </p>
        <p>
          My game mechanics wiki: how games handle health, movement, enemies and everything in between, written after
          I've played them.
        </p>
        <p className="welcome-stats">
          <Link to="/mechanics">{articleCount} mechanic articles</Link> · <Link to={library}>{gameCount} games in my library</Link>
        </p>
      </div>

      <div className="portals">
        <div className="portal-column">
          {featured && (
            <section className="portal">
              <h2>Featured mechanic</h2>
              <div className="portal-body">
                <p>
                  <Link to={`/mechanics/${featured.slug}`}>
                    <b>{featured.title}</b>
                  </Link>{" "}
                  {featured.excerpt}
                </p>
                <p className="small">
                  <Link to={`/mechanics/${featured.slug}`}>Read more</Link>
                  {featured.gameCount > 0 && ` · used in ${featured.gameCount} game${featured.gameCount === 1 ? "" : "s"}`}
                </p>
              </div>
            </section>
          )}

          {recent.length > 0 && (
            <section className="portal">
              <h2>Recently written</h2>
              <div className="portal-body">
                <ul className="recent">
                  {recent.map((r) => (
                    <li key={`${r.mechanicSlug}:${r.gameSlug}`}>
                      <Cover id={r.cover} src={r.image} title={r.gameTitle} size="thumb" />
                      <span>
                        <Link to={`/mechanics/${r.mechanicSlug}`}>{r.mechanicTitle}</Link> in{" "}
                        <Link to={`/games/${r.gameSlug}`}>
                          <i>{r.gameTitle}</i>
                        </Link>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}
        </div>

        <div className="portal-column">
          <section className="portal">
            <h2>Browse mechanics</h2>
            <div className="portal-body">
              <ul className="portal-list">
                {categoryCounts.map((c) => (
                  <li key={c.value}>
                    <Link to={`/mechanics?category=${c.value}`}>{c.label}</Link>{" "}
                    <span className="muted small">({c.count})</span>
                  </li>
                ))}
              </ul>
              <p className="small">
                <Link to="/mechanics">All mechanics</Link> · <Link to="/random">Random page</Link>
              </p>
            </div>
          </section>

          <section className="portal">
            <h2>My library</h2>
            <div className="portal-body">
              <ul className="portal-list">
                {STATUSES.map((s) => (
                  <li key={s}>
                    <Link to={`${library}?status=${encodeURIComponent(s)}`}>{STATUS_LABELS[s]}</Link>{" "}
                    <span className="muted small">({counts[s] ?? 0})</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      </div>

      {playing.length > 0 && (
        <section className="portal">
          <h2>What I'm playing</h2>
          <div className="portal-body">
            <div className="gallery">
              {playing.map((g) => (
                <GameCard key={g.slug} {...g} />
              ))}
            </div>
            <p className="small">
              <Link to={`${library}?status=playing`}>Everything I'm playing →</Link>
            </p>
          </div>
        </section>
      )}
    </article>
  );
}
