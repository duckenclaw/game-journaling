import { data, Form, Link, useSubmit } from "react-router";
import type { Route } from "./+types/library";
import { GameCard } from "../components/GameCard";
import { ArticleHeader } from "../components/wiki";
import { getLibrary, getUser, OWNER } from "../lib/db.server";
import { STATUS_LABELS, STATUSES, statusRank } from "../lib/format";
import { formatTotalHours, libraryStats, type StatRow } from "../lib/stats";

const SORTS = {
  status: "By status",
  title: "Title",
  release: "Newest release",
  oldest: "Oldest release",
  shortest: "Shortest first",
  longest: "Longest first",
} as const;

export async function loader({ params, request }: Route.LoaderArgs) {
  const user = await getUser(params.handle);
  if (!user) throw data(null, { status: 404 });

  const url = new URL(request.url);
  const status = url.searchParams.get("status") ?? "";
  const q = url.searchParams.get("q")?.trim() ?? "";
  const platform = url.searchParams.get("platform") ?? "";
  const genre = url.searchParams.get("genre") ?? "";
  const tag = url.searchParams.get("tag") ?? "";
  const sort = (url.searchParams.get("sort") ?? "status") as keyof typeof SORTS;

  const library = await getLibrary(user.id);
  // People who only signed in have no list to show.
  if (!library.length && user.handle !== OWNER) throw data(null, { status: 404 });

  // Facets come from the whole library so a filter never hides its own options.
  const platforms = [...new Set(library.map((g) => g.platform).filter((p): p is string => !!p))].sort();
  const genres = [...new Set(library.flatMap((g) => g.genres))].sort();

  const tags = [...new Set(library.flatMap((g) => g.steamTags))].sort();

  const needle = q.toLowerCase();
  const matchesFilters = (g: (typeof library)[number]) =>
    (!needle || g.title.toLowerCase().includes(needle)) &&
    (!platform || g.platform === platform) &&
    (!genre || g.genres.includes(genre)) &&
    (!tag || g.steamTags.includes(tag));

  const filtered = library.filter(matchesFilters);
  const counts = Object.fromEntries(STATUSES.map((s) => [s, filtered.filter((g) => g.status === s).length]));
  const games = filtered.filter((g) => !status || g.status === status);

  // getLibrary returns games by title, and sort() is stable, so title stays the tie-break.
  if (sort === "status") {
    games.sort((a, b) => statusRank(a.status) - statusRank(b.status));
  } else if (sort === "shortest" || sort === "longest") {
    const dir = sort === "shortest" ? 1 : -1;
    // Games without a time sink to the bottom either way.
    games.sort((a, b) => (a.hours == null ? (b.hours == null ? 0 : 1) : b.hours == null ? -1 : (a.hours - b.hours) * dir));
  } else if (sort !== "title") {
    const dir = sort === "release" ? -1 : 1;
    // Unknown release dates sink to the bottom either way.
    games.sort((a, b) => (a.release ?? "") === (b.release ?? "") ? 0 : !a.release ? 1 : !b.release ? -1 : a.release < b.release ? -dir : dir);
  }

  // Only on the All tab: a status tab already shows one status.
  const playing = status ? [] : filtered.filter((g) => g.status === "playing");
  // Also All-tab only; it follows the search, platform and genre filters.
  const stats = status ? null : libraryStats(filtered);

  return {
    user: { handle: user.handle, name: user.displayName ?? user.handle },
    games,
    playing,
    stats,
    total: filtered.length,
    counts,
    platforms,
    genres,
    tags,
    filters: { status, q, platform, genre, tag, sort },
  };
}

export function meta({ loaderData: data }: Route.MetaArgs) {
  if (!data) return [{ title: "Not found · duckenclaw wiki" }];
  return [
    { title: "My games · duckenclaw wiki" },
    { name: "description", content: "Every game I've finished, am playing or plan to play." },
  ];
}

export default function Library({ loaderData }: Route.ComponentProps) {
  const { games, playing, stats, total, counts, platforms, genres, tags, filters } = loaderData;
  const submit = useSubmit();
  const active = [filters.platform, filters.genre, filters.tag, filters.sort !== "status"].filter(Boolean).length;

  const tabHref = (status: string, extra: Record<string, string> = {}) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...filters, ...extra, status })) if (v && !(k === "sort" && v === "status")) params.set(k, v);
    const qs = params.toString();
    return qs ? `?${qs}` : ".";
  };

  return (
    <article className="article">
      <ArticleHeader title="My games" kicker="Game library" />
      <p className="lead">
        Every game I've finished, am playing, own or plan to play: {total} in all. A number on a cover means I've
        written mechanic notes for that game.
      </p>

      <nav className="tabs" aria-label="Status">
        <Link to={tabHref("")} aria-current={!filters.status ? "page" : undefined} preventScrollReset>
          All <span>{total}</span>
        </Link>
        {STATUSES.map((s) => (
          <Link key={s} to={tabHref(s)} aria-current={filters.status === s ? "page" : undefined} preventScrollReset>
            {STATUS_LABELS[s]} <span>{counts[s]}</span>
          </Link>
        ))}
      </nav>

      <Form
        // Remount on navigation so the uncontrolled inputs pick up the new URL's values.
        key={JSON.stringify(filters)}
        className="filters"
        method="get"
        preventScrollReset
        onChange={(e) => {
          // Selects apply immediately; the search box waits for Enter or Apply.
          if ((e.target as HTMLElement).tagName === "SELECT") submit(e.currentTarget, { preventScrollReset: true, replace: true });
        }}
      >
        {filters.status && <input type="hidden" name="status" value={filters.status} />}
        <label className="field field-grow">
          <span>Search</span>
          <input type="search" name="q" defaultValue={filters.q} placeholder="Game title" />
        </label>
        <input id="more-filters" type="checkbox" className="fold-switch" defaultChecked={active > 0} />
        <label htmlFor="more-filters" className="fold-label">
          Filters{active > 0 && ` (${active})`}
        </label>
        <div className="fold filter-fields">
          <label className="field">
            <span>Platform</span>
            <select name="platform" defaultValue={filters.platform}>
              <option value="">Any</option>
              {platforms.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Genre</span>
            <select name="genre" defaultValue={filters.genre}>
              <option value="">Any</option>
              {genres.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          </label>
          {tags.length > 0 && (
            <label className="field">
              <span>Steam tag</span>
              <select name="tag" defaultValue={filters.tag}>
                <option value="">Any</option>
                {tags.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            <span>Sort</span>
            <select name="sort" defaultValue={filters.sort}>
              {Object.entries(SORTS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button className="button" type="submit">
          Apply
        </button>
      </Form>

      {playing.length > 0 && (
        <section aria-labelledby="playing-title">
          <h2 id="playing-title">What I'm playing</h2>
          <div className="gallery">
            {playing.map((g) => (
              <GameCard key={g.slug} {...g} />
            ))}
          </div>
        </section>
      )}
      {stats && stats.finished > 0 && (
        <section aria-labelledby="stats-title">
          <h2 id="stats-title">Stats</h2>
          <p className="stats-lead">
            I've finished <strong>{stats.finished}</strong> games, about <strong>{formatTotalHours(stats.hours)}</strong>{" "}
            of play (main story and side content).{" "}
            {stats.timed < stats.finished && (
              <span className="small">
                {stats.finished - stats.timed} of them have no time estimate, so they add no hours.
              </span>
            )}
          </p>
          <input id="more-stats" type="checkbox" className="fold-switch" />
          <label htmlFor="more-stats" className="fold-label">
            By genre, platform, studio and publisher
          </label>
          <div className="stats-grid fold">
            <StatTable title="Genre" rows={stats.byGenre} href={(name) => tabHref("finished", { genre: name })} />
            <StatTable title="Platform" rows={stats.byPlatform} href={(name) => tabHref("finished", { platform: name })} />
            <StatTable title="Studio" rows={stats.byStudio} />
            <StatTable title="Publisher" rows={stats.byPublisher} />
          </div>
          <p className="small">A game counts once in each of its genres, studios and publishers.</p>
        </section>
      )}
      {(playing.length > 0 || (stats && stats.finished > 0)) && <h2>All games</h2>}

      {games.length ? (
        <div className="gallery">
          {games.map((g) => (
            <GameCard key={g.slug} {...g} />
          ))}
        </div>
      ) : (
        <p className="empty">No games match these filters.</p>
      )}
    </article>
  );
}

const STAT_ROWS = 10;

function StatTable({ title, rows, href }: { title: string; rows: StatRow[]; href?: (name: string) => string }) {
  if (!rows.length) return null;
  const shown = rows.slice(0, STAT_ROWS);
  return (
    <div className="table-scroll">
      <table className="wikitable stats-table">
        <caption>
          {title}
          {rows.length > STAT_ROWS && <span className="small"> · top {STAT_ROWS} of {rows.length}</span>}
        </caption>
        <thead>
          <tr>
            <th scope="col">{title}</th>
            <th scope="col" className="num">Games</th>
            <th scope="col" className="num">Hours</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.name}>
              <th scope="row">
                {href ? (
                  <Link to={href(r.name)} preventScrollReset>
                    {r.name}
                  </Link>
                ) : (
                  r.name
                )}
              </th>
              <td className="num">{r.games}</td>
              <td className="num">{r.hours ? formatTotalHours(r.hours) : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
