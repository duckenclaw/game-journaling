import { data, Link, redirect, useFetcher } from "react-router";
import type { Route } from "./+types/game";
import { Cover } from "../components/Cover";
import { ArticleHeader, CategoryBar, H2, H3, Hatnote, Html, Infobox, LastEdited, Toc, type TocItem } from "../components/wiki";
import { games as gamesTable } from "../../src/db/schema.js";
import { getViewer, offerEdit } from "../lib/auth.server";
import { getGame, getLinkIndex, getUser, OWNER, renamedTo } from "../lib/db.server";
import { ENTITY_KIND_LABELS, ENTITY_KINDS, formatHours, formatPlaytime, groupByCategory, humanize, STATUS_LABELS, STATUSES } from "../lib/format";
import { plainExcerpt, renderMarkdown } from "../lib/markdown.server";
import { sourceLinks } from "../lib/repo.server";

export async function loader({ params, request }: Route.LoaderArgs) {
  const owner = await getUser(OWNER);
  const result = owner && (await getGame(params.slug, owner.id));
  if (!result) {
    const slug = await renamedTo(gamesTable, params.slug);
    if (slug) throw redirect(`/games/${encodeURIComponent(slug)}`, 301);
    throw data(null, { status: 404 });
  }

  const links = await getLinkIndex();
  const { game, entry, developers, publishers, director, mechanics, entities } = result;
  const md = (text: string | null) => renderMarkdown(text, links, game.slug);

  const viewer = await getViewer(request);
  const edits = [game.updatedAt, entry?.updatedAt].filter((d): d is Date => !!d);

  return {
    owner: owner.handle,
    canEdit: offerEdit(viewer),
    ownList: viewer.owner,
    game: {
      slug: game.slug,
      title: game.title,
      cover: game.coverImageId,
      image: game.imageUrl,
      source: game.bggId ? "BoardGameGeek" : "IGDB",
      designers: game.designers,
      release: game.releaseHuman ?? game.release,
      hours: game.approximateHours,
      engine: game.engine,
      genres: game.genres,
      modes: game.modes,
      perspectives: game.perspectives,
      tags: game.tags,
      steamTags: game.steamTags,
      gameplayHtml: md(game.gameplayMd),
      synopsisHtml: md(game.synopsisMd),
      excerpt: plainExcerpt(entry?.reviewMd ?? game.gameplayMd),
      updatedAt: edits.length ? new Date(Math.max(...edits.map((d) => d.getTime()))).toISOString() : null,
      sourceLinks: sourceLinks(game.sourceFile),
    },
    entry: entry && {
      status: entry.status,
      platform: entry.platform,
      minutesPlayed: entry.minutesPlayed,
      reviewHtml: md(entry.reviewMd),
      notesHtml: md(entry.notesMd),
    },
    credits: {
      developers: developers.map((d) => d.slug),
      publishers: publishers.map((p) => p.slug),
      director: director?.slug ?? null,
    },
    mechanics: groupByCategory(
      mechanics.map((m) => ({ slug: m.slug, title: m.title, category: m.category, html: md(m.bodyMd) })),
    ),
    entities: ENTITY_KINDS.map((kind) => ({
      kind,
      label: ENTITY_KIND_LABELS[kind],
      items: entities
        .filter((e) => e.kind === kind)
        .map((e) => ({
          slug: e.slug,
          title: e.title,
          excerpt: plainExcerpt(e.descriptionMd ?? e.behaviourMd, 160),
          mechanics: e.mechanics,
        })),
    })).filter((g) => g.items.length),
  };
}

export function meta({ loaderData: data }: Route.MetaArgs) {
  if (!data) return [{ title: "Not found · duckenclaw wiki" }];
  return [
    { title: `${data.game.title} · duckenclaw wiki` },
    { name: "description", content: data.game.excerpt || `${data.game.title}: notes and game mechanics.` },
  ];
}

export default function Game({ loaderData }: Route.ComponentProps) {
  const { owner, canEdit, ownList, game, entry, credits, mechanics, entities } = loaderData;
  const library = `/u/${owner}`;
  const editHere = canEdit ? `/edit/games/${encodeURIComponent(game.slug)}` : null;
  const written = mechanics.flatMap((g) => g.items).filter((m) => m.html).length;

  const toc: TocItem[] = [
    entry?.reviewHtml && { label: "Review" },
    { label: "Mechanics", children: mechanics.map((g) => g.label) },
    ...entities.map((g) => ({ label: g.label })),
    entry?.notesHtml && { label: "Notes" },
    game.synopsisHtml && { label: "Synopsis" },
  ].filter((i): i is TocItem => !!i);

  const categories = [
    { label: "Games", to: library },
    entry?.status && { label: `${STATUS_LABELS[entry.status]} games`, to: `${library}?status=${encodeURIComponent(entry.status)}` },
    entry?.platform && { label: `${entry.platform} games`, to: `${library}?platform=${encodeURIComponent(entry.platform)}` },
    ...game.genres.map((g) => ({ label: g, to: `${library}?genre=${encodeURIComponent(g)}` })),
    written > 0 && { label: "Games with mechanic notes", to: "/mechanics" },
  ].filter((c): c is { label: string; to: string } => !!c);

  return (
    <article className="article">
      <ArticleHeader title={game.title} crumbs={[{ label: "Games", to: library }]} edit={editHere ? { to: editHere, label: "Edit" } : null} />

      <Infobox
        title={game.title}
        image={<Cover id={game.cover} src={game.image} title={game.title} size="hero" />}
        caption={game.cover || game.image ? `Cover art from ${game.source}` : null}
        rows={[
          [
            "Status",
            ownList ? (
              <StatusControl key={game.slug} slug={game.slug} status={entry?.status ?? null} />
            ) : (
              entry?.status && (
                <span className={`pill pill-${entry.status.replace(" ", "-")}`}>{STATUS_LABELS[entry.status]}</span>
              )
            ),
          ],
          ["Platform", entry?.platform],
          ["Time played", entry?.minutesPlayed ? `${formatPlaytime(entry.minutesPlayed)} on Steam` : null],
          ["My notes", ownList && <Link to={`/admin/list/${encodeURIComponent(game.slug)}`}>Edit review and notes</Link>],
        ]}
        sections={[
          {
            title: "Game information",
            rows: [
              ["Developer", credits.developers.map(humanize).join(", ")],
              ["Publisher", credits.publishers.map(humanize).join(", ")],
              ["Director", credits.director && humanize(credits.director)],
              ["Designers", game.designers.join(", ")],
              ["Engine", game.engine],
              ["Released", game.release],
              ["Time to beat", game.hours != null && `${formatHours(game.hours)} (main + sides)`],
              ["Genres", game.genres.join(", ")],
              [game.source === "BoardGameGeek" ? "Players" : "Modes", game.modes.join(", ")],
              ["Perspective", game.perspectives.join(", ")],
            ],
          },
        ]}
      />

      {game.gameplayHtml ? (
        <Html className="lead" html={game.gameplayHtml} />
      ) : (
        <p className="lead">
          <b>{game.title}</b>{" "}
          {entry ? (
            <>
              is a game in <Link to={library}>{owner}'s library</Link>.
            </>
          ) : (
            "has no description yet."
          )}
        </p>
      )}

      <Toc items={toc} />

      {entry?.reviewHtml && (
        <section>
          <H2>Review</H2>
          <Html html={entry.reviewHtml} />
        </section>
      )}

      <section>
        <H2>Mechanics</H2>
        {mechanics.length ? (
          mechanics.map((group) => {
            const notes = group.items.filter((m) => m.html);
            const listed = group.items.filter((m) => !m.html);
            return (
              <div key={group.label}>
                <H3 id={group.label}>{group.label}</H3>
                {notes.map((m) => (
                  <div key={m.slug} className="usage">
                    <h4>{m.title}</h4>
                    <Hatnote>
                      Main article: <Link to={`/mechanics/${m.slug}`}>{m.title}</Link>
                    </Hatnote>
                    <Html html={m.html} />
                  </div>
                ))}
                {listed.length > 0 && (
                  <p>
                    {notes.length ? "Also: " : ""}
                    {listed.map((m, i) => (
                      <span key={m.slug}>
                        {i > 0 && " · "}
                        <Link to={`/mechanics/${m.slug}`}>{m.title}</Link>
                      </span>
                    ))}
                  </p>
                )}
              </div>
            );
          })
        ) : (
          <p className="muted">No mechanic notes for this game yet.</p>
        )}
      </section>

      {entities.map((group) => (
        <section key={group.kind}>
          <H2>{group.label}</H2>
          <div className="table-scroll">
            <table className="wikitable">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Description</th>
                  <th scope="col">Mechanics</th>
                </tr>
              </thead>
              <tbody>
                {group.items.map((e) => (
                  <tr key={e.slug}>
                    <th scope="row">
                      <Link to={`/games/${e.slug}`}>{e.title}</Link>
                    </th>
                    <td>{e.excerpt}</td>
                    <td>
                      {e.mechanics.map((m, i) => (
                        <span key={m.slug}>
                          {i > 0 && ", "}
                          <Link to={`/mechanics/${m.slug}`}>{m.title}</Link>
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      {entry?.notesHtml && (
        <section>
          <H2>Notes</H2>
          <Html html={entry.notesHtml} />
        </section>
      )}

      {game.synopsisHtml && (
        <section>
          <H2>Synopsis</H2>
          <Html html={game.synopsisHtml} />
        </section>
      )}

      {(game.gameplayHtml || game.synopsisHtml) && (
        <p className="small muted">Summary and synopsis from {game.source}.</p>
      )}

      {game.steamTags.length > 0 && (
        <details className="navbox" open>
          <summary>Steam tags</summary>
          <p>
            {game.steamTags.map((tag, i) => (
              <span key={tag}>
                {i > 0 && " · "}
                <Link to={`/u/${owner}?tag=${encodeURIComponent(tag)}`}>{tag}</Link>
              </span>
            ))}
          </p>
        </details>
      )}

      {game.tags.length > 0 && (
        <details className="navbox">
          <summary>
            {game.source === "BoardGameGeek" ? "BGG mechanics" : "IGDB keywords"} ({game.tags.length})
          </summary>
          <p>{game.tags.join(" · ")}</p>
        </details>
      )}

      <CategoryBar links={categories} />
      <LastEdited at={game.updatedAt} source={game.sourceLinks} editHere={editHere} />
    </article>
  );
}

/** Changes the status as soon as another one is picked; only shown when logged in. */
function StatusControl({ slug, status }: { slug: string; status: string | null }) {
  const fetcher = useFetcher<{ error: string | null }>();
  const shown = String(fetcher.formData?.get("status") ?? status ?? "");
  return (
    <fetcher.Form method="post" action={`/admin/list/${encodeURIComponent(slug)}`}>
      <input type="hidden" name="intent" value="status" />
      <select name="status" aria-label="Status" value={shown} onChange={(e) => fetcher.submit(e.currentTarget.form)}>
        <option value="">None</option>
        {STATUSES.map((s) => (
          <option key={s} value={s}>
            {STATUS_LABELS[s]}
          </option>
        ))}
      </select>
      {fetcher.data?.error && <div role="alert">{fetcher.data.error}</div>}
    </fetcher.Form>
  );
}
