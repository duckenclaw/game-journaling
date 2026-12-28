import { Form, Link, useActionData } from "react-router";
import type { Route } from "./+types/dashboard";
import { requireAdmin } from "../../lib/auth.server";
import { githubEnabled, readSyncState, refresh } from "../../lib/content.server";
import { AdminShell, adminLinks, adminMeta, ErrorNote, SubmitButton } from "../../admin/ui";

export const links = adminLinks;
export const meta = () => adminMeta("Dashboard");

export async function loader({ request }: Route.LoaderArgs) {
  const { owner } = await requireAdmin(request);
  return { owner, state: readSyncState(), github: githubEnabled(), repo: process.env.GITHUB_REPO ?? null };
}

export async function action({ request }: Route.ActionArgs) {
  await requireAdmin(request);
  try {
    const form = await request.formData();
    const state = await refresh({ allowMassDeletion: form.get("allowDeletions") === "on" });
    return { ok: `Synced ${state.sha ? state.sha.slice(0, 7) : "local content"}.`, error: null };
  } catch (err) {
    return { ok: null, error: `Refresh failed: ${err instanceof Error ? err.message : err}` };
  }
}

export default function Dashboard({ loaderData }: Route.ComponentProps) {
  const { owner, state, github, repo } = loaderData;
  const result = useActionData<typeof action>();
  const counts = state ? Object.entries(state.counts) : [];

  return (
    <AdminShell title="Dashboard">
      <p>
        {github ? (
          <>
            Content comes from <a href={`https://github.com/${repo}`}>{repo}</a>; edits here are committed there.
          </>
        ) : (
          <>GitHub isn't configured, so edits here are written to the local files only.</>
        )}
      </p>

      <h2>Last sync</h2>
      {state ? (
        <>
          <p>
            {new Date(state.at).toLocaleString("en-GB", { timeZone: "UTC" })} UTC
            {state.sha && (
              <>
                {" · commit "}
                {repo ? <a href={`https://github.com/${repo}/commit/${state.sha}`}>{state.sha.slice(0, 7)}</a> : state.sha.slice(0, 7)}
              </>
            )}
          </p>
          <ul className="admin-stats">
            {counts.map(([type, c]) => (
              <li key={type}>
                <strong>{c.created + c.updated + c.unchanged}</strong>
                {type}
                {c.created + c.updated + c.deleted > 0 && (
                  <span className="admin-hint">
                    {" "}
                    +{c.created} ~{c.updated} −{c.deleted}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {state.errors.length > 0 && (
            <>
              <h2>Errors ({state.errors.length})</h2>
              <ul className="admin-warnings">
                {state.errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </>
          )}
          {state.warnings.length > 0 && (
            <details>
              <summary>Warnings ({state.warnings.length})</summary>
              <ul className="admin-warnings">
                {state.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      ) : (
        <p>No sync recorded yet.</p>
      )}

      <Form method="post" className="admin-form" style={{ marginTop: 24 }}>
        {result?.ok && <p className="admin-ok">{result.ok}</p>}
        <ErrorNote error={result?.error} />
        <label>
          <input type="checkbox" name="allowDeletions" /> Allow this sync to remove more than 20 pages
        </label>
        <SubmitButton busy="Pulling and syncing…">{github ? "Pull & sync now" : "Sync now"}</SubmitButton>
      </Form>

      {owner && <MyList />}

      <h2>Create</h2>
      <ul>
        <li>
          <Link to="/admin/games/new">Add or refresh a game</Link> from IGDB or BoardGameGeek
        </li>
        <li>
          <Link to="/admin/mechanics/new">New mechanic</Link>
        </li>
        <li>
          <Link to="/admin/entities/new">New enemy, boss or obstacle</Link>
        </li>
      </ul>
    </AdminShell>
  );
}

function MyList() {
  return (
    <>
      <h2>My list</h2>
      <p>
        Change a status on any game's page while you're logged in. The list exists only in the site's database, so
        download a copy now and then.
      </p>
      <ul>
        <li>
          <a href="/admin/list/export?format=json">Download as JSON</a>, which can be restored
        </li>
        <li>
          <a href="/admin/list/export">Download as markdown</a>, to read
        </li>
        <li>
          <Link to="/admin/steam">Refresh from Steam</Link>: your hours, library and wishlist
        </li>
      </ul>
    </>
  );
}
