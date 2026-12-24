import { data, Link, redirect } from "react-router";
import type { Route } from "./+types/entity";
import { Cover } from "../components/Cover";
import { ArticleHeader, CategoryBar, H2, Html, Infobox, LastEdited, Toc } from "../components/wiki";
import { entities as entitiesTable } from "../../src/db/schema.js";
import { getViewer, offerEdit } from "../lib/auth.server";
import { getEntity, getLinkIndex, OWNER, renamedTo } from "../lib/db.server";
import { categoryLabel, ENTITY_KIND_LABELS } from "../lib/format";
import { plainExcerpt, renderMarkdown } from "../lib/markdown.server";
import { sourceLinks } from "../lib/repo.server";

const KIND_LABELS = { enemy: "Enemy", boss: "Boss", obstacle: "Obstacle" } as const;

export async function loader({ params, request }: Route.LoaderArgs) {
  const result = await getEntity(params.slug, params.entity);
  if (!result) {
    const slug = await renamedTo(entitiesTable, `${params.slug}/${params.entity}`);
    if (slug) throw redirect(`/games/${slug.split("/").map(encodeURIComponent).join("/")}`, 301);
    throw data(null, { status: 404 });
  }
  const links = await getLinkIndex();
  const { entity, game, mechanics, variantOf, variants } = result;
  const md = (text: string | null) => renderMarkdown(text, links, game.slug);

  return {
    canEdit: offerEdit(await getViewer(request)),
    library: `/u/${OWNER}`,
    game,
    entity: {
      slug: entity.slug,
      title: entity.title,
      kind: entity.kind,
      kindLabel: KIND_LABELS[entity.kind],
      kindPlural: ENTITY_KIND_LABELS[entity.kind],
      sections: [
        ["Description", md(entity.descriptionMd)],
        ["Behaviour", md(entity.behaviourMd)],
        ["Counterplay", md(entity.counterplayMd)],
        ["Notes", md(entity.notesMd)],
      ].filter(([, html]) => html) as [string, string][],
      excerpt: plainExcerpt(entity.descriptionMd ?? entity.behaviourMd),
      updatedAt: entity.updatedAt.toISOString(),
      source: sourceLinks(entity.sourceFile),
    },
    mechanics: mechanics.map((m) => ({
      slug: m.slug,
      title: m.title,
      category: m.category ? categoryLabel(m.category) : null,
      excerpt: plainExcerpt(m.definitionMd, 160),
    })),
    variantOf,
    variants,
  };
}

export function meta({ loaderData: data }: Route.MetaArgs) {
  if (!data) return [{ title: "Not found · duckenclaw wiki" }];
  return [
    { title: `${data.entity.title} (${data.game.title}) · duckenclaw wiki` },
    {
      name: "description",
      content: data.entity.excerpt || `${data.entity.title}, ${data.entity.kindLabel.toLowerCase()} in ${data.game.title}.`,
    },
  ];
}

export default function Entity({ loaderData }: Route.ComponentProps) {
  const { canEdit, library, game, entity, mechanics, variantOf, variants } = loaderData;
  const editHere = canEdit ? `/edit/games/${entity.slug.split("/").map(encodeURIComponent).join("/")}` : null;
  const href = (slug: string) => `/games/${slug}`;
  const gameAnchor = `${href(game.slug)}#${entity.kindPlural.toLowerCase()}`;

  const linkList = (items: { slug: string; title: string }[], to: (slug: string) => string) =>
    items.map((v, i) => (
      <span key={v.slug}>
        {i > 0 && ", "}
        <Link to={to(v.slug)}>{v.title}</Link>
      </span>
    ));

  return (
    <article className="article">
      <ArticleHeader
        edit={editHere ? { to: editHere, label: "Edit" } : null}
        title={entity.title}
        crumbs={[
          { label: "Games", to: library },
          { label: game.title, to: href(game.slug) },
          { label: entity.kindPlural, to: gameAnchor },
        ]}
        kicker={`${entity.kindLabel} in ${game.title}`}
      />

      <Infobox
        title={entity.title}
        image={<Cover id={game.cover} src={game.image} title={game.title} size="thumb" />}
        caption={<Link to={href(game.slug)}>{game.title}</Link>}
        rows={[
          ["Type", entity.kindLabel],
          ["Game", <Link to={href(game.slug)}>{game.title}</Link>],
          ["Variant of", variantOf && <Link to={href(variantOf.slug)}>{variantOf.title}</Link>],
          ["Variants", variants.length > 0 && linkList(variants, href)],
          ["Mechanics", mechanics.length > 0 && linkList(mechanics, (s) => `/mechanics/${s}`)],
        ]}
      />

      <p className="lead">
        The <b>{entity.title}</b> is {/^[aeiou]/i.test(entity.kindLabel) ? "an" : "a"} {entity.kindLabel.toLowerCase()} in{" "}
        <Link to={href(game.slug)}>
          <i>{game.title}</i>
        </Link>
        {variantOf && (
          <>
            , a variant of the <Link to={href(variantOf.slug)}>{variantOf.title}</Link>
          </>
        )}
        .
      </p>

      <Toc items={[...entity.sections.map(([h]) => ({ label: h })), ...(mechanics.length ? [{ label: "Mechanics" }] : [])]} />

      {entity.sections.map(([heading, html]) => (
        <section key={heading}>
          <H2>{heading}</H2>
          <Html html={html} />
        </section>
      ))}

      {mechanics.length > 0 && (
        <section>
          <H2>Mechanics</H2>
          <div className="table-scroll">
            <table className="wikitable">
              <thead>
                <tr>
                  <th scope="col">Mechanic</th>
                  <th scope="col">Category</th>
                  <th scope="col">Definition</th>
                </tr>
              </thead>
              <tbody>
                {mechanics.map((m) => (
                  <tr key={m.slug}>
                    <th scope="row">
                      <Link to={`/mechanics/${m.slug}`}>{m.title}</Link>
                    </th>
                    <td>{m.category}</td>
                    <td>{m.excerpt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <CategoryBar
        links={[
          { label: game.title, to: href(game.slug) },
          { label: entity.kindPlural, to: gameAnchor },
          ...(variantOf ? [{ label: `${variantOf.title} variants`, to: href(variantOf.slug) }] : []),
        ]}
      />
      <LastEdited at={entity.updatedAt} source={entity.source} editHere={editHere} />
    </article>
  );
}
