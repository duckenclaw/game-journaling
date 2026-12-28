import { data, Form, Link, redirect, useActionData } from "react-router";
import type { Route } from "./+types/list-entry";
import { db } from "../../../src/db/index.js";
import { getEntry, removeEntry, saveEntry, setEntryFields, StaleEntryError, type EntryInput } from "../../../src/library/entries.js";
import { getViewer, requireOwner } from "../../lib/auth.server";
import { listChanged } from "../../lib/calendar.server";
import { getPlatforms, getUser, OWNER } from "../../lib/db.server";
import { STATUS_LABELS, STATUSES } from "../../lib/format";
import { AdminShell, adminLinks, adminMeta, ErrorNote, field, SubmitButton } from "../../admin/ui";

export const links = adminLinks;
export const meta = ({ loaderData }: Route.MetaArgs) => adminMeta(loaderData ? `${loaderData.title} on my list` : "My list");

async function load(slug: string) {
  const owner = await getUser(OWNER);
  const found = owner && (await getEntry(db, owner.id, slug));
  if (!found) throw data(null, { status: 404 });
  return { ...found, userId: owner.id };
}

export async function loader({ request, params }: Route.LoaderArgs) {
  await requireOwner(request);
  const { game, entry, version } = await load(params.slug);
  return {
    slug: game.slug,
    title: game.title,
    listed: !!entry,
    status: entry?.status ?? "",
    platform: entry?.platform ?? "",
    review: entry?.reviewMd ?? "",
    notes: entry?.notesMd ?? "",
    version,
    platforms: await getPlatforms(),
  };
}

export async function action({ request, params }: Route.ActionArgs) {
  // A redirect to the login page would throw away what was just written.
  if (!(await getViewer(request)).owner) return { error: "You're signed out, or this isn't your list. Sign in from another tab, then save again here." };

  const { game, entry, userId } = await load(params.slug);
  const form = await request.formData();
  const status = field(form, "status");
  if (status && !(STATUSES as readonly string[]).includes(status)) return { error: "Unknown status." };
  const page = `/games/${encodeURIComponent(game.slug)}`;
  const updateCalendar = () => {
    if (status !== (entry?.status ?? "")) listChanged(status === "not started" ? game.slug : undefined);
  };

  switch (field(form, "intent")) {
    case "status":
      await setEntryFields(db, userId, game.id, { status: (status || null) as EntryInput["status"] });
      updateCalendar();
      return { error: null };
    case "remove":
      if (form.get("confirm") !== "on") return { error: "Tick the box to confirm removing this game from your list." };
      await removeEntry(db, userId, game.id);
      listChanged();
      return redirect(page);
    case "save":
      try {
        const input = {
          status: (status || null) as EntryInput["status"],
          platform: field(form, "platform"),
          reviewMd: String(form.get("review") ?? ""),
          notesMd: String(form.get("notes") ?? ""),
        };
        await saveEntry(db, userId, game.id, input, field(form, "version"));
        updateCalendar();
        return redirect(page);
      } catch (err) {
        if (err instanceof StaleEntryError) return { error: err.message };
        console.error(err);
        return { error: "Couldn't save. Your text is still here; try again." };
      }
    default:
      return { error: "Unknown action." };
  }
}

export default function ListEntry({ loaderData }: Route.ComponentProps) {
  const { slug, title, listed, status, platform, review, notes, version, platforms } = loaderData;
  const result = useActionData<typeof action>();

  return (
    <AdminShell title={title}>
      <p className="admin-hint">
        Your list entry for <Link to={`/games/${encodeURIComponent(slug)}`}>{title}</Link>. It is saved on the site, not in the
        game's file. Markdown and [[links]] work in both boxes.
      </p>
      {/* Keyed by game, so moving to another entry never carries text over. */}
      <Form method="post" className="admin-form" key={slug}>
        <input type="hidden" name="version" defaultValue={version} />
        <div className="admin-row">
          <label className="admin-field">
            Status
            <select name="status" defaultValue={status}>
              <option value="">None</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]} ({s})
                </option>
              ))}
            </select>
          </label>
          <label className="admin-field">
            Platform
            <input name="platform" list="admin-platforms" defaultValue={platform} />
          </label>
          <datalist id="admin-platforms">
            {platforms.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </div>
        <label className="admin-field">
          Review
          <textarea name="review" rows={6} defaultValue={review} />
        </label>
        <label className="admin-field">
          Notes
          <textarea name="notes" rows={18} defaultValue={notes} />
        </label>
        <ErrorNote error={result?.error} />
        <SubmitButton busy="Saving…" name="intent" value="save">
          Save
        </SubmitButton>
      </Form>

      {listed && (
        <details>
          <summary>Remove from my list</summary>
          <Form method="post" className="admin-form">
            <p>This deletes your status, review and notes for {title}. The game's page stays.</p>
            <label>
              <input type="checkbox" name="confirm" required /> Yes, delete them
            </label>
            <SubmitButton busy="Removing…" name="intent" value="remove">
              Remove
            </SubmitButton>
          </Form>
        </details>
      )}
    </AdminShell>
  );
}
