import { data, Link, redirect } from "react-router";
import type { Route } from "./+types/mechanic";
import { Cover } from "../components/Cover";
import { ArticleHeader, CategoryBar, H2, H3, Hatnote, Html, Infobox, LastEdited, Toc } from "../components/wiki";
import { mechanics as mechanicsTable } from "../../src/db/schema.js";
import { getViewer, offerEdit } from "../lib/auth.server";
import { getLinkIndex, getMechanic, renamedTo } from "../lib/db.server";
import { categoryLabel, releaseYear } from "../lib/format";
import { plainExcerpt, renderMarkdown } from "../lib/markdown.server";
import { newMechanicUrl, sourceLinks } from "../lib/repo.server";

export async function loader({ params, request }: Route.LoaderArgs) {
  const result = await getMechanic(params.slug);
  if (!result) {
    const slug = await renamedTo(mechanicsTable, params.slug);
    if (slug) throw redirect(`/mechanics/${encodeURIComponent(slug)}`, 301);
    throw data(null, { status: 404 });
  }
  const links = await getLinkIndex();
  const { mechanic, related, games, usedBy } = result;

  return {
    editHere: offerEdit(await getViewer(request)) ? `/edit/mechanics/${encodeURIComponent(mechanic.slug)}` : null,
    mechanic: {
      title: mechanic.title,
      category: mechanic.category,
      categoryLabel: mechanic.category ? categoryLabel(mechanic.category) : null,
      written: !!mechanic.sourceFile,
      aliases: mechanic.aliases,
      tags: mechanic.tags,
      definitionHtml: renderMarkdown(mechanic.definitionMd, links),
      excerpt: plainExcerpt(mechanic.definitionMd),
      updatedAt: mechanic.updatedAt.toISOString(),
      source: sourceLinks(mechanic.sourceFile),
      writeUrl: mechanic.sourceFile ? null : newMechanicUrl(mechanic.title),
    },
    related,
    games: games.map((g) => ({
      slug: g.slug,
      title: g.title,
      cover: g.cover,
      image: g.image,
      year: releaseYear(g.release),
      author: g.author,
      html: renderMarkdown(g.bodyMd, links, g.slug),
    })),
    usedBy,
  };
}

export function meta({ loaderData: data }: Route.MetaArgs) {
  if (!data) return [{ title: "Not found · duckenclaw wiki" }];
  return [
    { title: `${data.mechanic.title} · Mechanics · duckenclaw wiki` },
    { name: "description", content: data.mechanic.excerpt || `How games use ${data.mechanic.title}.` },
  ];
}

export default function Mechanic({ loaderData }: Route.ComponentProps) {
  const { editHere, mechanic, related, games, usedBy } = loaderData;
  const crumbs = [{ label: "Mechanics", to: "/mechanics" }];
  if (mechanic.category) crumbs.push({ label: mechanic.categoryLabel!, to: `/mechanics?category=${mechanic.category}` });

  const toc = [
    { label: "In games", children: games.map((g) => g.title) },
    usedBy.length > 0 && { label: "Used by" },
    related.length > 0 && { label: "See also" },
  ].filter((i) => !!i) as { label: string; children?: string[] }[];

  return (
    <article className="article">
      <ArticleHeader title={mechanic.title} crumbs={crumbs} kicker={mechanic.categoryLabel && `${mechanic.categoryLabel} mechanic`} edit={editHere ? { to: editHere, label: mechanic.written ? "Edit" : "Write" } : null} />

      <Infobox
        title={mechanic.title}
        rows={[
          ["Category", mechanic.category && <Link to={`/mechanics?category=${mechanic.category}`}>{mechanic.categoryLabel}</Link>],
          ["Also called", mechanic.aliases.join(", ")],
          [
            "Tags",
            mechanic.tags.length > 0 &&
              mechanic.tags.map((t, i) => (
                <span key={t}>
                  {i > 0 && ", "}
                  <Link to={`/mechanics?tag=${encodeURIComponent(t)}`}>{t}</Link>
                </span>
              )),
          ],
          ["Games", games.length || null],
          ["Used by", usedBy.length ? `${usedBy.length} enemies and objects` : null],
          [
            "Related",
            related.length > 0 &&
              related.map((r, i) => (
                <span key={r.slug}>
                  {i > 0 && ", "}
                  <Link to={`/mechanics/${r.slug}`}>{r.title}</Link>
                </span>
              )),
          ],
        ]}
      />

      {mechanic.definitionHtml ? (
        <Html className="lead" html={mechanic.definitionHtml} />
      ) : (
        <div className="notice">
          {mechanic.written
            ? "This mechanic has no definition yet."
            : "This page has not been written yet. A game links to this mechanic, but it has no article of its own."}
          {editHere && !mechanic.written ? (
            <>
              {" "}
              <Link to={editHere}>Write it</Link>.
            </>
          ) : mechanic.writeUrl && (
            <>
              {" "}
              <a href={mechanic.writeUrl}>Write it on GitHub</a>.
            </>
          )}
        </div>
      )}

      <Toc items={toc} />

      <section>
        <H2>In games</H2>
        {games.length === 0 && <p className="muted">No game notes yet.</p>}
        {games.map((g) => (
          <div key={g.slug} className="usage usage-game">
            <Link to={`/games/${g.slug}`} className="thumb" aria-hidden="true" tabIndex={-1}>
              <Cover id={g.cover} src={g.image} title={g.title} size="thumb" />
            </Link>
            <div>
              <H3 id={g.title}>
                {g.title}
                {g.year && <span className="muted small"> ({g.year})</span>}
              </H3>
              <Hatnote>
                Main article: <Link to={`/games/${g.slug}`}>{g.title}</Link>
              </Hatnote>
              {g.html ? <Html html={g.html} /> : <p className="muted">Listed in the game's notes without a write-up.</p>}
            </div>
          </div>
        ))}
      </section>

      {usedBy.length > 0 && (
        <section>
          <H2>Used by</H2>
          <div className="table-scroll">
            <table className="wikitable">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Type</th>
                  <th scope="col">Game</th>
                </tr>
              </thead>
              <tbody>
                {usedBy.map((e) => (
                  <tr key={e.slug}>
                    <th scope="row">
                      <Link to={`/games/${e.slug}`}>{e.title}</Link>
                    </th>
                    <td className="capitalize">{e.kind}</td>
                    <td>
                      <Link to={`/games/${e.gameSlug}`}>{e.gameTitle}</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {related.length > 0 && (
        <section>
          <H2>See also</H2>
          <ul>
            {related.map((r) => (
              <li key={r.slug}>
                <Link to={`/mechanics/${r.slug}`}>{r.title}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <CategoryBar
        links={[
          { label: "Mechanics", to: "/mechanics" },
          ...(mechanic.category ? [{ label: mechanic.categoryLabel!, to: `/mechanics?category=${mechanic.category}` }] : []),
          ...mechanic.tags.map((t) => ({ label: t, to: `/mechanics?tag=${encodeURIComponent(t)}` })),
          ...(!mechanic.written ? [{ label: "Articles to write", to: "/mechanics?unwritten=1" }] : []),
        ]}
      />
      {mechanic.written && <LastEdited at={mechanic.updatedAt} source={mechanic.source} editHere={editHere} />}
    </article>
  );
}
