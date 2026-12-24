import { Form, Link, useActionData } from "react-router";
import type { Route } from "./+types/steam";
import { requireAdmin } from "../../lib/auth.server";
import { getUser, OWNER } from "../../lib/db.server";
import { STATUS_LABELS } from "../../lib/format";
import { AdminShell, adminLinks, adminMeta, ErrorNote, SubmitButton } from "../../admin/ui";
import { db } from "../../../src/db/index.js";
import { fetchOwned, fetchWishlist, steamId } from "../../../src/steam/client.js";
import { applyList, planList } from "../../../src/steam/import-list.js";

export const links = adminLinks;
export const meta = () => adminMeta("Import from Steam");

async function plan() {
  const owner = await getUser(OWNER);
  if (!owner) throw new Error("The list's owner doesn't exist yet; sync first");
  const id = steamId();
  const [owned, wishlist] = await Promise.all([fetchOwned(id), fetchWishlist(id)]);
  return { owner, ...(await planList(db, owner.id, owned, wishlist)) };
}

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  try {
    const { changes, kept, noPage, wishlistWithoutPage } = await plan();
    return { changes, kept, noPage, wishlistWithoutPage, error: null };
  } catch (err) {
    return { changes: [], kept: 0, noPage: [], wishlistWithoutPage: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function action({ request }: Route.ActionArgs) {
  await requireAdmin(request);
  try {
    const { owner, changes } = await plan();
    return { ok: `Updated ${await applyList(db, owner.id, changes)} games on your list.`, error: null };
  } catch (err) {
    return { ok: null, error: `Nothing was changed: ${err instanceof Error ? err.message : err}` };
  }
}

export default function Steam({ loaderData }: Route.ComponentProps) {
  const { changes, kept, noPage, wishlistWithoutPage, error } = loaderData;
  const result = useActionData<typeof action>();
  const groups = [
    { title: "New, from your library", to: "bought", items: changes.filter((c) => c.to === "bought" && c.from === null) },
    { title: "In your backlog, now owned", to: "bought", items: changes.filter((c) => c.from !== null) },
    { title: "New, from your wishlist", to: "not started", items: changes.filter((c) => c.to === "not started") },
  ].filter((g) => g.items.length);

  return (
    <AdminShell title="Import from Steam">
      <p>
        Adds your Steam library as {STATUS_LABELS.bought} and your wishlist as {STATUS_LABELS["not started"]}. Games already on your
        list keep their status, review and notes; only a {STATUS_LABELS["not started"]} game you now own becomes {STATUS_LABELS.bought}.
      </p>
      <ErrorNote error={error ?? result?.error} />
      {result?.ok && <p className="admin-ok">{result.ok}</p>}

      {!error && (
        <Form method="post" className="admin-form">
          <p>
            {changes.length ? `${changes.length} games to update` : "Nothing to update"}; {kept} stay as they are.
          </p>
          {changes.length > 0 && <SubmitButton busy="Updating…">Update my list</SubmitButton>}
        </Form>
      )}

      {groups.map((g) => (
        <details key={g.title}>
          <summary>
            {g.title} → {STATUS_LABELS[g.to]} ({g.items.length})
          </summary>
          <ul>
            {g.items.map((c) => (
              <li key={c.slug}>
                <Link to={`/games/${encodeURIComponent(c.slug)}`}>{c.title}</Link>
              </li>
            ))}
          </ul>
        </details>
      ))}
      {noPage.length + wishlistWithoutPage > 0 && (
        <details>
          <summary>Skipped, no page ({noPage.length + wishlistWithoutPage})</summary>
          <p>
            Not on IGDB, DLC, or added on Steam since <code>npm run steam:pages</code> last ran.
          </p>
          <ul>
            {noPage.map((g) => (
              <li key={g.appId}>{g.name}</li>
            ))}
            {wishlistWithoutPage > 0 && <li>{wishlistWithoutPage} from the wishlist</li>}
          </ul>
        </details>
      )}
    </AdminShell>
  );
}
