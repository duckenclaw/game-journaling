import { Form, Link, useActionData } from "react-router";
import type { Route } from "./+types/calendar";
import { AdminShell, adminLinks, adminMeta, ErrorNote, SubmitButton } from "../../admin/ui";
import { requireOwner } from "../../lib/auth.server";
import { previewReleases, updateCalendar } from "../../lib/calendar.server";
import { formatDay } from "../../lib/format";
import { missingCalendarVariables, serviceAccountEmail } from "../../../src/calendar/google.js";
import type { ReleaseChange } from "../../../src/calendar/releases.js";

export const links = adminLinks;
export const meta = () => adminMeta("Release calendar");

export async function loader({ request }: Route.LoaderArgs) {
  await requireOwner(request);
  const setup = {
    missing: missingCalendarVariables(),
    shareWith: serviceAccountEmail(),
    // The address Google itself uses to open or add a calendar.
    open: process.env.CALENDAR_ID ? `https://calendar.google.com/calendar/u/0?cid=${Buffer.from(process.env.CALENDAR_ID.trim()).toString("base64url")}` : null,
  };
  if (setup.missing.length) return { ...setup, plan: null, error: null };
  try {
    return { ...setup, plan: (await previewReleases()).plan, error: null };
  } catch (err) {
    return { ...setup, plan: null, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function action({ request }: Route.ActionArgs) {
  await requireOwner(request);
  const restore = (await request.formData()).get("restore") === "on";
  const { added, updated, removed, errors } = await updateCalendar(() => restore);
  const done = [added && `${added} added`, updated && `${updated} changed`, removed && `${removed} removed`].filter(Boolean).join(", ");
  return { ok: done ? `Calendar updated: ${done}.` : errors.length ? null : "Nothing had to change.", errors };
}

function whatChanges(c: ReleaseChange): string {
  if (c.action === "add") return "Add";
  if (c.action === "remove") return c.slug ? "Remove: no date any more" : "Remove: not on your list";
  return c.from !== c.to && c.from ? `Move from ${formatDay(c.from)}` : "Correct the text";
}

export default function ReleaseCalendar({ loaderData }: Route.ComponentProps) {
  const { missing, shareWith, open, plan, error } = loaderData;
  const result = useActionData<typeof action>();
  const pending = plan ? plan.changes.length : 0;

  return (
    <AdminShell title="Release calendar">
      <p>
        Backlog games that aren't out yet, as all-day events in your Google calendar, with their dates from IGDB. It updates by
        itself when your list changes.{" "}
        {open && <a href={open}>Open in Google Calendar</a>}
      </p>
      {result?.ok && (
        <p className="admin-ok" role="status">
          {result.ok}
        </p>
      )}
      {result?.errors.map((e) => <ErrorNote key={e} error={e} />)}
      {!result?.errors.length && <ErrorNote error={error} />}

      {(missing.length > 0 || error) && <Setup missing={missing} shareWith={shareWith} />}

      {plan && (
        <>
          <Form method="post" className="admin-form">
            <h2>{pending ? `To update (${pending})` : "Up to date"}</h2>
            {pending > 0 && <Changes items={plan.changes} />}
            {plan.deleted.length > 0 && (
              <details>
                <summary>Deleted in Google Calendar ({plan.deleted.length})</summary>
                <Changes items={plan.deleted} />
                <label>
                  <input type="checkbox" name="restore" /> Put these back
                </label>
              </details>
            )}
            {pending + plan.deleted.length > 0 && <SubmitButton busy="Updating the calendar…">Update calendar</SubmitButton>}
          </Form>

          {plan.scheduled.length > 0 && (
            <>
              <h2>In the calendar ({plan.scheduled.length})</h2>
              <ul className="release-list">
                {plan.scheduled.map((g) => (
                  <li key={g.slug}>
                    <time dateTime={g.date}>{formatDay(g.date)}</time>
                    <Link to={`/games/${encodeURIComponent(g.slug)}`}>{g.summary}</Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          <Games title="Waiting for a date" note="IGDB has none yet. They are added once it does, at the next update." items={plan.undated} />
          <Games title="Not found on IGDB" note="Their events, if any, stay as they are. Check the igdb-id on the page." items={plan.unknown} />
        </>
      )}
    </AdminShell>
  );
}

function Changes({ items }: { items: ReleaseChange[] }) {
  return (
    <ul className="release-list">
      {items.map((c) => (
        <li key={c.id}>
          <time dateTime={c.to ?? c.from ?? undefined}>{formatDay((c.to ?? c.from)!)}</time>
          <span>
            {c.slug ? <Link to={`/games/${encodeURIComponent(c.slug)}`}>{c.event?.summary ?? c.title}</Link> : c.title}
            <span className="admin-hint"> {whatChanges(c)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Games({ title, note, items }: { title: string; note: string; items: { slug: string; title: string }[] }) {
  if (!items.length) return null;
  return (
    <details>
      <summary>
        {title} ({items.length})
      </summary>
      <p className="admin-hint">{note}</p>
      <ul>
        {items.map((g) => (
          <li key={g.slug}>
            <Link to={`/games/${encodeURIComponent(g.slug)}`}>{g.title}</Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

function Setup({ missing, shareWith }: { missing: string[]; shareWith: string | null }) {
  return (
    <section className="admin-setup">
      <h2>Connect Google Calendar</h2>
      {missing.length > 0 && (
        <p>
          Not set on the server:{" "}
          {missing.map((name, i) => (
            <span key={name}>
              {i > 0 && ", "}
              <code>{name}</code>
            </span>
          ))}
          . The calendar's secret iCal address can't be used: it is read-only.
        </p>
      )}
      <ol>
        <li>
          In the <a href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com">Google Cloud console</a>, pick or
          create a project and enable the Google Calendar API.
        </li>
        <li>
          Under <a href="https://console.cloud.google.com/iam-admin/serviceaccounts">Service accounts</a>, create one without any roles,
          then <em>Keys → Add key → JSON</em>.
        </li>
        <li>
          In Google Calendar, open the calendar's <em>Settings and sharing</em> and share it with{" "}
          {shareWith ? <code>{shareWith}</code> : "the service account's email address"}, with <em>Make changes to events</em>.
        </li>
        <li>
          Set <code>GOOGLE_SERVICE_ACCOUNT_KEY</code> to the text of the JSON file, and <code>CALENDAR_ID</code> to the ID under{" "}
          <em>Integrate calendar</em>.
        </li>
      </ol>
    </section>
  );
}
