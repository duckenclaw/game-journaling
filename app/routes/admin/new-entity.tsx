import { Form, redirect, useActionData } from "react-router";
import type { Route } from "./+types/new-entity";
import { commitAuthor, requireAdmin } from "../../lib/auth.server";
import { getPickLists } from "../../lib/admin.server";
import { commit, freshen, StagedIO } from "../../lib/content.server";
import { categoryLabel, ENTITY_KINDS } from "../../lib/format";
import { AdminShell, adminLinks, adminMeta, ErrorNote, field, SubmitButton } from "../../admin/ui";
import { entityFileContent, entityPath } from "../../../src/content/templates.js";
import type { EntityKindName } from "../../../src/content/categories.js";
import { toSlug } from "../../../src/sync/wiki-link.js";

export const links = adminLinks;
export const meta = () => adminMeta("New enemy or obstacle");

const KIND_NAMES: Record<EntityKindName, string> = { enemy: "Enemy", boss: "Boss", obstacle: "Obstacle" };

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  const lists = await getPickLists();
  return { ...lists, game: new URL(request.url).searchParams.get("game") ?? "" };
}

export async function action({ request }: Route.ActionArgs) {
  const viewer = await requireAdmin(request);
  const form = await request.formData();
  const kind = field(form, "kind") as EntityKindName;
  const title = field(form, "title");
  const gameSlug = field(form, "game");
  const mechanics = form.getAll("mechanics").map(String);
  const variantOf = field(form, "variantOf");

  if (!ENTITY_KINDS.includes(kind)) return { error: "Pick a type." };
  if (!title || !toSlug(title)) return { error: "A name is required." };

  try {
    await freshen();
    const { games } = await getPickLists();
    if (!games.some((g) => g.slug === gameSlug)) return { error: `No game with the file name “${gameSlug}”. Pick one from the list.` };

    const io = new StagedIO();
    const path = entityPath(gameSlug, title);
    if (io.read(path) != null) return { error: `${path} already exists.` };
    io.write(path, entityFileContent({ kind, title, gameSlug, mechanics, variantOf, description: field(form, "description") }, io));

    await commit(io, `Add ${kind} ${title} (${gameSlug})`, await commitAuthor(viewer));
    return redirect(`/games/${encodeURIComponent(gameSlug)}/${encodeURIComponent(toSlug(title))}`);
  } catch (err) {
    return { error: `Couldn't create the page: ${err instanceof Error ? err.message : err}` };
  }
}

export default function NewEntity({ loaderData }: Route.ComponentProps) {
  const { games, mechanics, entities, game } = loaderData;
  const result = useActionData<typeof action>();

  return (
    <AdminShell title="New enemy, boss or obstacle">
      <p className="admin-hint">
        Things with an in-world identity that belong to one game. List the mechanics it uses; the mechanic pages link back.
      </p>
      <Form method="post" className="admin-form">
        <div className="admin-row">
          <label className="admin-field">
            Game
            <input name="game" list="admin-games" defaultValue={game} required placeholder="Neva" />
            <span className="admin-hint">Game file name, e.g. Neva or Hollow-Knight</span>
          </label>
          <label className="admin-field" style={{ flex: "0 1 160px" }}>
            Type
            <select name="kind" defaultValue="enemy">
              {ENTITY_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_NAMES[k]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <datalist id="admin-games">
          {games.map((g) => (
            <option key={g.slug} value={g.slug}>
              {g.title}
            </option>
          ))}
        </datalist>

        <div className="admin-row">
          <label className="admin-field">
            Name
            <input name="title" required placeholder="Darkness Mask" />
          </label>
          <label className="admin-field">
            Variant of
            <input name="variantOf" list="admin-entities" placeholder="(optional) another entity of the same game" />
          </label>
        </div>
        <datalist id="admin-entities">
          {entities.map((e) => (
            <option key={e.slug} value={e.slug.split("/")[1]}>
              {e.title} ({e.slug.split("/")[0]})
            </option>
          ))}
        </datalist>

        <label className="admin-field">
          Description
          <textarea name="description" placeholder="What it looks like and where it shows up. Markdown and [[links]] work." />
        </label>

        <fieldset className="admin-field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend>Mechanics it uses</legend>
          <div className="admin-checks">
            {mechanics.map((m) => (
              <label key={m.slug}>
                <input type="checkbox" name="mechanics" value={m.slug} />
                <span>
                  {m.title} <span className="admin-hint">{m.category ? categoryLabel(m.category) : ""}</span>
                </span>
              </label>
            ))}
          </div>
          <span className="admin-hint">Missing one? Create it under New mechanic first.</span>
        </fieldset>

        <ErrorNote error={result?.error} />
        <SubmitButton busy="Creating…">Create page</SubmitButton>
      </Form>
    </AdminShell>
  );
}
