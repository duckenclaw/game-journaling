import { Form, Link, useActionData } from "react-router";
import type { Route } from "./+types/steam";
import { requireOwner } from "../../lib/auth.server";
import { listChanged } from "../../lib/calendar.server";
import { getUser, OWNER } from "../../lib/db.server";
import { STATUS_LABELS } from "../../lib/format";
import { AdminShell, adminLinks, adminMeta, ErrorNote, SubmitButton } from "../../admin/ui";
import { db } from "../../../src/db/index.js";
import { fetchOwned, fetchWishlist, steamId } from "../../../src/steam/client.js";
import { applyList, planList, type ListChange } from "../../../src/steam/import-list.js";

export const links = adminLinks;
export const meta = () => adminMeta("Steam");

async function plan() {
  const owner = await getUser(OWNER);
  if (!owner) throw new Error("The list's owner doesn't exist yet; sync first");
  const id = steamId();
  const [owned, wishlist] = await Promise.all([fetchOwned(id), fetchWishlist(id)]);
  return { owner, ...(await planList(db, owner.id, owned, wishlist)) };
}

const count = (n: number) => `${n} game${n === 1 ? "" : "s"}`;

export async function loader({ request }: Route.LoaderArgs) {
  await requireOwner(request);
  try {
    const { changes, playedOwned, playtime, kept, noPage, wishlistWithoutPage } = await plan();
    return { changes, playedOwned, times: playtime.length, kept, noPage, wishlistWithoutPage, error: null };
  } catch (err) {
    return { changes: [], playedOwned: [], times: 0, kept: 0, noPage: [], wishlistWithoutPage: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function action({ request }: Route.ActionArgs) {
  await requireOwner(request);
  try {
    const form = await request.formData();
    const { owner, changes, playedOwned, playtime } = await plan();
    const wanted = form.get("playedOwned") === "on" ? [...changes, ...playedOwned] : changes;
    const { statuses, times } = await applyList(db, owner.id, { changes: wanted, playtime });
    if (statuses) listChanged();
    return { ok: `Updated the status of ${count(statuses)} and the hours of ${count(times)}.`, error: null };
  } catch (err) {
    return { ok: null, error: `Nothing was changed: ${err instanceof Error ? err.message : err}` };
  }
}

export default function Steam({ loaderData }: Route.ComponentProps) {
  const { changes, playedOwned, times, kept, noPage, wishlistWithoutPage, error } = loaderData;
  const result = useActionData<typeof action>();
  const from = (status: ListChange["from"], to: ListChange["to"]) => changes.filter((c) => c.from === status && c.to === to);
  const groups = [
    { title: "In your backlog, played 2 hours or more", to: "played", items: from("not started", "played") },
    { title: "In your backlog, now owned", to: "bought", items: from("not started", "bought") },
    { title: "New, played 2 hours or more", to: "played", items: from(null, "played") },
    { title: "New, from your library", to: "bought", items: from(null, "bought") },
    { title: "Owned, played 2 hours or more (only if you tick the box)", to: "played", items: playedOwned },
    { title: "New, from your wishlist", to: "not started", items: changes.filter((c) => c.to === "not started") },
  ].filter((g) => g.items.length);

  return (
    <AdminShell title="Steam">
      <p>
        Updates the hours you've played, and adds your Steam library and wishlist to your list: a game you own as{" "}
        {STATUS_LABELS.bought}, or {STATUS_LABELS.played} from 2 hours on, and a wish as {STATUS_LABELS["not started"]}. Games already
        listed keep their status, review and notes, except that a {STATUS_LABELS["not started"]} game you own moves on the same way.
      </p>
      <ErrorNote error={error ?? result?.error} />
      {result?.ok && <p className="admin-ok">{result.ok}</p>}

      {!error && (
        <Form method="post" className="admin-form">
          <p>
            New hours for {count(times)}. A new status for {count(changes.length)}; {kept} keep theirs.
          </p>
          {playedOwned.length > 0 && (
            <label>
              <input type="checkbox" name="playedOwned" /> Also mark {count(playedOwned.length)} I own and have played for 2 hours or
              more as {STATUS_LABELS.played}
            </label>
          )}
          {changes.length + times + playedOwned.length > 0 && <SubmitButton busy="Updating…">Refresh my list</SubmitButton>}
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
