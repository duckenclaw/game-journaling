import { data, Form, redirect, useActionData } from "react-router";
import type { Route } from "./+types/proposals";
import { ErrorNote, field, SubmitButton } from "../admin/ui";
import { ProposalList } from "../components/ProposalList";
import { proposalsEnabled, requireEditor } from "../lib/auth.server";
import { contributeUrl } from "../lib/repo.server";
import adminCss from "../styles/admin.css?url";
import { db } from "../../src/db/index.js";
import { MAX_OPEN, proposalsBy } from "../../src/proposals/proposals.js";
import { toSlug } from "../../src/sync/wiki-link.js";

export const links = () => [{ rel: "stylesheet", href: adminCss }];
export const meta = () => [{ title: "Contribute · duckenclaw wiki" }, { name: "robots", content: "noindex" }];

export async function loader({ request }: Route.LoaderArgs) {
  if (!proposalsEnabled()) throw data(null, { status: 404 });
  const { account, edit } = await requireEditor(request);
  const mine = account ? await proposalsBy(db, account.id) : [];
  return {
    publishes: edit === "publish",
    max: MAX_OPEN,
    guide: contributeUrl(),
    proposals: mine.map(({ id, title, isNew, summary, state, note, createdAt }) => ({ id, title, isNew, summary, state, note, at: createdAt.toISOString() })),
  };
}

export async function action({ request }: Route.ActionArgs) {
  await requireEditor(request);
  const slug = toSlug(field(await request.formData(), "name"));
  if (!slug) return { error: "Write the mechanic's name." };
  return redirect(`/edit/mechanics/${encodeURIComponent(slug)}`); // opens the page if it already exists
}

export default function Proposals({ loaderData }: Route.ComponentProps) {
  const { publishes, max, guide, proposals } = loaderData;
  const result = useActionData<typeof action>();
  return (
    <div className="admin">
      <h1 className="admin-title">Contribute</h1>
      <p>
        Open any game, mechanic or enemy page and choose <strong>Edit</strong>.{" "}
        {publishes ? "What you save is published right away." : `A maintainer reads your edit before it goes live. You can have ${max} waiting at once.`}
        {guide && (
          <>
            {" "}
            The <a href={guide}>guide</a> says what belongs on a page.
          </>
        )}
      </p>

      <h2>Write a new mechanic</h2>
      <Form method="post" className="admin-form">
        <label className="admin-field">
          Name
          <input name="name" required maxLength={80} placeholder="Wall Jump" />
        </label>
        <ErrorNote error={result?.error} />
        <SubmitButton busy="Opening…">Start writing</SubmitButton>
      </Form>

      <h2>My proposals</h2>
      {proposals.length ? <ProposalList items={proposals} /> : <p>You haven't sent any yet.</p>}
      {publishes && (
        <p className="admin-hint">
          Edits you publish yourself aren't listed here; they're in each page's history.
        </p>
      )}
    </div>
  );
}
