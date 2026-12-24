import { Form, redirect, useActionData } from "react-router";
import type { Route } from "./+types/new-mechanic";
import { commitAuthor, requireAdmin } from "../../lib/auth.server";
import { commit, freshen, StagedIO } from "../../lib/content.server";
import { CATEGORY_LABELS, MECHANIC_CATEGORIES } from "../../lib/format";
import { AdminShell, adminLinks, adminMeta, ErrorNote, field, splitList, SubmitButton } from "../../admin/ui";
import { mechanicFileContent, mechanicPath } from "../../../src/content/templates.js";
import type { MechanicCategory } from "../../../src/content/categories.js";
import { toSlug } from "../../../src/sync/wiki-link.js";

export const links = adminLinks;
export const meta = () => adminMeta("New mechanic");

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  return null;
}

export async function action({ request }: Route.ActionArgs) {
  const viewer = await requireAdmin(request);
  const form = await request.formData();
  const title = field(form, "title");
  const category = field(form, "category");
  if (!title || !toSlug(title)) return { error: "A title is required." };
  if (category && !(MECHANIC_CATEGORIES as readonly string[]).includes(category)) return { error: "Unknown category." };

  try {
    await freshen();
    const io = new StagedIO();
    const path = mechanicPath(title);
    if (io.read(path) != null) return { error: `${path} already exists.` };

    io.write(
      path,
      mechanicFileContent(
        {
          title,
          category: (category || null) as MechanicCategory | null,
          aliases: splitList(form.get("aliases")),
          tags: splitList(form.get("tags")),
          definition: field(form, "definition"),
        },
        io,
      ),
    );
    await commit(io, `Add mechanic ${title}`, await commitAuthor(viewer));
    return redirect(`/mechanics/${encodeURIComponent(toSlug(title))}`);
  } catch (err) {
    return { error: `Couldn't create the mechanic: ${err instanceof Error ? err.message : err}` };
  }
}

export default function NewMechanic() {
  const result = useActionData<typeof action>();
  return (
    <AdminShell title="New mechanic">
      <p className="admin-hint">
        A mechanic is a rule or verb that can show up in many games. Per-game notes go under “# Games” in the file, or under
        “# Mechanics” in a game's file.
      </p>
      <Form method="post" className="admin-form">
        <div className="admin-row">
          <label className="admin-field">
            Title
            <input name="title" required placeholder="Perfect Dodge" />
          </label>
          <label className="admin-field">
            Category
            <select name="category" defaultValue="">
              <option value="">None yet</option>
              {MECHANIC_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="admin-row">
          <label className="admin-field">
            Aliases
            <input name="aliases" placeholder="Witch Time, Flurry Rush" />
            <span className="admin-hint">Comma-separated</span>
          </label>
          <label className="admin-field">
            Tags
            <input name="tags" placeholder="combat, timing" />
            <span className="admin-hint">Comma-separated</span>
          </label>
        </div>
        <label className="admin-field">
          Definition
          <textarea name="definition" placeholder="What the mechanic is, independent of any one game. Markdown and [[links]] work." />
        </label>
        <ErrorNote error={result?.error} />
        <SubmitButton busy="Creating…">Create mechanic</SubmitButton>
      </Form>
    </AdminShell>
  );
}
