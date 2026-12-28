import { Form, Link, useActionData, useRouteLoaderData } from "react-router";
import type { Route } from "./+types/dashboard";
import type { loader as rootLoader } from "../../root";
import { AdminShell, adminLinks, adminMeta, ErrorNote, Panel, SubmitButton } from "../../admin/ui";
import { requireAdmin } from "../../lib/auth.server";
import { calendarReady, lastCalendarRun } from "../../lib/calendar.server";
import { githubEnabled, readSyncState, refresh } from "../../lib/content.server";
import { getUser, OWNER } from "../../lib/db.server";
import { formatDay, formatMoment } from "../../lib/format";
import { services } from "../../lib/services.server";
import { upcomingReleases } from "../../../src/calendar/releases.js";
import { db } from "../../../src/db/index.js";

export const links = adminLinks;
export const meta = () => adminMeta("Overview");

const SHOWN = 5;

/** The list, the calendar and the services are the owner's; other maintainers get the rest. */
async function ownerPanels() {
  const user = await getUser(OWNER);
  const upcoming = user ? await upcomingReleases(db, user.id) : [];
  return {
    handle: OWNER,
    upcoming: upcoming.slice(0, SHOWN),
    more: Math.max(0, upcoming.length - SHOWN),
    calendarReady: calendarReady(),
    calendarRun: lastCalendarRun(),
    services: services(),
  };
}

export async function loader({ request }: Route.LoaderArgs) {
  const { owner } = await requireAdmin(request);
  return {
    mine: owner ? await ownerPanels() : null,
    state: readSyncState(),
    github: githubEnabled(),
    repo: process.env.GITHUB_REPO ?? null,
  };
}

export async function action({ request }: Route.ActionArgs) {
  await requireAdmin(request);
  try {
    const form = await request.formData();
    const state = await refresh({ allowMassDeletion: form.get("allowDeletions") === "on" });
    return { ok: `Synced ${state.sha ? state.sha.slice(0, 7) : "local content"}.`, error: null, refused: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: null, error: `Sync failed: ${message}`, refused: message.startsWith("This sync would remove") };
  }
}

type Mine = NonNullable<Route.ComponentProps["loaderData"]["mine"]>;

export default function Overview({ loaderData }: Route.ComponentProps) {
  const { mine, state, github, repo } = loaderData;
  return (
    <AdminShell title="Overview">
      <Attention errors={state?.errors ?? []} calendarErrors={mine?.calendarRun?.errors ?? []} />

      <Form method="get" action="/admin/games/new" className="admin-quick" role="search" aria-label="Add a game">
        <label className="admin-field">
          Add or refresh a game
          <input name="find" type="search" placeholder="No More Heroes 2" required />
        </label>
        <label className="admin-field admin-quick-source">
          Source
          <select name="source" defaultValue="igdb">
            <option value="igdb">Video games</option>
            <option value="bgg">Tabletop</option>
          </select>
        </label>
        <button type="submit" className="admin-button">
          Search
        </button>
      </Form>

      <div className="panels">
        {mine && <Upcoming {...mine} />}
        <Pages state={state} github={github} repo={repo} />
        {mine && <MyList handle={mine.handle} />}
        {mine && <Services items={mine.services} />}
      </div>
    </AdminShell>
  );
}

function Attention({ errors, calendarErrors }: { errors: string[]; calendarErrors: string[] }) {
  const waiting = useRouteLoaderData<typeof rootLoader>("root")?.waiting ?? 0;
  if (!waiting && !errors.length && !calendarErrors.length) return null;
  return (
    <section className="attention" aria-labelledby="attention">
      <h2 id="attention">Needs attention</h2>
      <ul>
        {waiting > 0 && (
          <li>
            <Link to="/admin/review">
              {waiting === 1 ? "1 edit is" : `${waiting} edits are`} waiting for review
            </Link>
          </li>
        )}
        {calendarErrors.length > 0 && (
          <li>
            <Link to="/admin/calendar">The release calendar wasn't fully updated</Link>: {calendarErrors[0]}
            {calendarErrors.length > 1 && ` (and ${calendarErrors.length - 1} more)`}
          </li>
        )}
        {errors.length > 0 && (
          <li>
            {errors.length === 1 ? "1 page" : `${errors.length} pages`} couldn't be read in the last sync
            <ul className="admin-warnings">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </li>
        )}
      </ul>
    </section>
  );
}

function Upcoming({ upcoming, more, calendarReady, calendarRun }: Mine) {
  return (
    <Panel title="Upcoming releases" action={<Link to="/admin/calendar">Calendar</Link>}>
      {upcoming.length ? (
        <ul className="release-list">
          {upcoming.map((g) => (
            <li key={g.slug}>
              <time dateTime={g.date}>{g.vague ?? formatDay(g.date)}</time>
              <Link to={`/games/${encodeURIComponent(g.slug)}`}>{g.title}</Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>Nothing in your backlog has a release date ahead.</p>
      )}
      <p className="admin-hint">
        {more > 0 && `${more} more in your backlog. `}
        {!calendarReady ? (
          <>
            Google Calendar isn't connected yet. <Link to="/admin/calendar">Set it up</Link>
          </>
        ) : calendarRun ? (
          `Calendar last updated ${formatMoment(calendarRun.at)}.`
        ) : (
          "The calendar updates when your list changes."
        )}
      </p>
    </Panel>
  );
}

function MyList({ handle }: Pick<Mine, "handle">) {
  return (
    <Panel title="My list" action={<Link to={`/u/${handle}`}>Open</Link>}>
      <p>
        <Link to="/admin/steam">Refresh from Steam</Link>
        <span className="admin-hint"> Hours, library and wishlist</span>
      </p>
      <p>
        Download a backup: <a href="/admin/list/export?format=json">JSON</a> or <a href="/admin/list/export">markdown</a>
      </p>
      <p className="admin-hint">The list exists only in the site's database. The JSON file can be restored; markdown is for reading.</p>
    </Panel>
  );
}

function Pages({ state, github, repo }: Pick<Route.ComponentProps["loaderData"], "state" | "github" | "repo">) {
  const result = useActionData<typeof action>();
  const counts = state ? Object.entries(state.counts) : [];
  return (
    <Panel title="Pages" action={github && repo ? <a href={`https://github.com/${repo}`}>GitHub</a> : undefined}>
      {state ? (
        <>
          <dl className="admin-counts">
            {counts.map(([type, c]) => (
              <div key={type}>
                <dt>{type}</dt>
                <dd>
                  {c.created + c.updated + c.unchanged}
                  {c.created + c.updated + c.deleted > 0 && (
                    <span className="admin-hint" title="Added, changed and removed in the last sync">
                      {" "}
                      +{c.created} ~{c.updated} −{c.deleted}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          <p className="admin-hint">
            Last synced {formatMoment(state.at)}
            {state.sha && (
              <>
                {", commit "}
                {repo ? <a href={`https://github.com/${repo}/commit/${state.sha}`}>{state.sha.slice(0, 7)}</a> : state.sha.slice(0, 7)}
              </>
            )}
            {!github && ". GitHub isn't connected, so edits only change the local files"}.
          </p>
        </>
      ) : (
        <p>No sync recorded yet.</p>
      )}
      <Form method="post" className="admin-form">
        {result?.ok && (
          <p className="admin-ok" role="status">
            {result.ok}
          </p>
        )}
        <ErrorNote error={result?.error} />
        {result?.refused && (
          <label>
            <input type="checkbox" name="allowDeletions" /> Remove these pages anyway
          </label>
        )}
        <SubmitButton className="admin-button-quiet" busy="Syncing…">
          {github ? "Pull & sync now" : "Sync now"}
        </SubmitButton>
      </Form>
      {state && state.warnings.length > 0 && (
        <details>
          <summary>Warnings ({state.warnings.length})</summary>
          <ul className="admin-warnings">
            {state.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </details>
      )}
    </Panel>
  );
}

function Services({ items }: { items: Mine["services"] }) {
  return (
    <Panel title="Services">
      <ul className="services">
        {items.map((s) => (
          <li key={s.name}>
            <span>
              <strong>{s.name}</strong>
              <span className="admin-hint"> {s.use}</span>
              {s.missing.length > 0 && (
                <span className="services-missing">
                  Set{" "}
                  {s.missing.map((name, i) => (
                    <span key={name}>
                      {i > 0 && ", "}
                      <code>{name}</code>
                    </span>
                  ))}
                </span>
              )}
            </span>
            <span className={s.missing.length ? "service-off" : "service-on"}>{s.missing.length ? "Not set up" : "Set up"}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
