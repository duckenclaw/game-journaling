import { Form, useActionData } from "react-router";
import type { Route } from "./+types/people";
import { AdminShell, adminLinks, adminMeta, ErrorNote, field, SubmitButton } from "../../admin/ui";
import { day } from "../../components/ProposalList";
import { requireAdmin } from "../../lib/auth.server";
import { OWNER } from "../../lib/db.server";
import { listPeople, ROLES, setRole } from "../../../src/accounts/roles.js";
import { db } from "../../../src/db/index.js";

export const links = adminLinks;
export const meta = () => adminMeta("People");

const LABELS = {
  new: "New: edits are reviewed",
  trusted: "Trusted: publishes directly",
  maintainer: "Maintainer: reviews and manages",
  blocked: "Blocked: can only read",
} satisfies Record<(typeof ROLES)[number], string>;

export async function loader({ request }: Route.LoaderArgs) {
  const { owner } = await requireAdmin(request);
  const people = await listPeople(db);
  return {
    people: people.map((p) => ({
      ...p,
      since: p.since.toISOString(),
      isOwner: p.handle === OWNER,
      fixed: p.handle === OWNER || (p.role === "maintainer" && !owner),
    })),
    roles: ROLES.filter((r) => owner || r !== "maintainer"),
  };
}

export async function action({ request }: Route.ActionArgs) {
  const viewer = await requireAdmin(request);
  const form = await request.formData();
  const id = Number(field(form, "id"));
  const error = await setRole(db, viewer, id, field(form, "role"), OWNER);
  return { id, error };
}

export default function People({ loaderData }: Route.ComponentProps) {
  const { people, roles } = loaderData;
  const result = useActionData<typeof action>();
  return (
    <AdminShell title="People">
      <p>Everyone who has signed in with GitHub. A changed role counts from their next click.</p>
      <ErrorNote error={result?.error} />
      <ul className="people">
        {people.map((p) => (
          <li key={p.id}>
            <span>
              <a href={`https://github.com/${p.login}`}>{p.login}</a>
              {p.name && p.name !== p.login && ` (${p.name})`}
              <br />
              <span className="admin-hint">since {day(p.since)}</span>
            </span>
            {p.fixed ? (
              <span>{p.isOwner ? "Owner" : LABELS[p.role]}</span>
            ) : (
              <Form method="post" className="people-role">
                <input type="hidden" name="id" value={p.id} />
                <select name="role" defaultValue={p.role} aria-label={`Role of ${p.login}`}>
                  {roles.map((r) => (
                    <option key={r} value={r}>
                      {LABELS[r]}
                    </option>
                  ))}
                </select>
                <SubmitButton className="admin-button-quiet">Set</SubmitButton>
                {result?.id === p.id && !result.error && <span role="status">Saved</span>}
              </Form>
            )}
          </li>
        ))}
      </ul>
      {!people.length && <p>Nobody yet.</p>}
    </AdminShell>
  );
}
