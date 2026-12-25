import { data, Form, Link, redirect, useActionData } from "react-router";
import type { Route } from "./+types/proposal";
import { ErrorNote, field, SubmitButton } from "../admin/ui";
import { DiffView } from "../components/DiffView";
import { day, stateLabel } from "../components/ProposalList";
import { Html } from "../components/wiki";
import { actingUserId, getViewer, proposalsEnabled, signInUrl } from "../lib/auth.server";
import { freshen, StagedIO } from "../lib/content.server";
import { getLinkIndex } from "../lib/db.server";
import { renderMarkdown } from "../lib/markdown.server";
import { pullUrl } from "../lib/repo.server";
import adminCss from "../styles/admin.css?url";
import { checkStaged } from "../../src/content/check.js";
import { githubConfig } from "../../src/content/github.js";
import { contentRoot } from "../../src/content/io.js";
import { editorFields, pageAddress, readPage } from "../../src/content/page-file.js";
import { db } from "../../src/db/index.js";
import { pageDiff } from "../../src/proposals/page-diff.js";
import { askForChange, close, getProposal, isOutdated, originalText, ProposalError, proposedText, publish } from "../../src/proposals/proposals.js";

// One proposal: its author follows it here, and a maintainer reviews it. Nobody else sees it on the
// site, so nothing unreviewed is shown to visitors.

export const links = () => [{ rel: "stylesheet", href: adminCss }];
export const meta = ({ loaderData }: Route.MetaArgs) => [
  { title: `${loaderData ? `Proposal: ${loaderData.title}` : "Not found"} · duckenclaw wiki` },
  { name: "robots", content: "noindex, nofollow" },
];

async function open(request: Request, id: string) {
  if (!proposalsEnabled()) throw data(null, { status: 404 });
  const viewer = await getViewer(request);
  if (!viewer.account && !viewer.admin) throw redirect(signInUrl(request));
  const p = await getProposal(db, Number(id));
  const mine = !!p?.authorId && p.authorId === viewer.account?.id;
  if (!p || !(mine || viewer.admin)) throw data(null, { status: 404 });
  return { p, mine, viewer };
}

const problemsIn = (file: string, text: string) => checkStaged(contentRoot(), new Map([[file, text]]));

export async function loader({ request, params }: Route.LoaderArgs) {
  const { p, mine, viewer } = await open(request, params.id);
  const page = pageAddress(p.address)!;
  const base = {
    id: p.id,
    title: p.title,
    summary: p.summary,
    isNew: p.isNew,
    state: p.state,
    note: p.note,
    reviewer: p.reviewer,
    at: p.createdAt.toISOString(),
    head: p.headSha,
    author: p.author && { login: p.author.login ?? p.author.handle, name: p.author.name },
    href: page.href,
    editUrl: `/edit/${page.href.slice(1)}?proposal=${p.id}`,
    pull: pullUrl(p.pull),
    outdated: p.state === "open" && isOutdated(p, new StagedIO().read(page.file)),
    sent: mine && new URL(request.url).searchParams.has("sent"),
    canEdit: p.state === "open" && (viewer.admin || (mine && viewer.edit != null)),
    canWithdraw: p.state === "open" && mine && viewer.edit != null,
    canReview: p.state === "open" && viewer.admin,
    reviews: viewer.admin,
  };
  try {
    const cfg = githubConfig()!;
    const [after, before] = await Promise.all([proposedText(cfg, p), originalText(cfg, p)]);
    const now = readPage(after, page.kind);
    const was = before ? readPage(before, page.kind) : null;
    const line = (v = "") => v.split("\n").filter(Boolean).join(", ");
    return {
      ...base,
      content: {
        details: editorFields(page.kind)
          .filter((f) => (now.values[f.key] ?? "") !== (was?.values[f.key] ?? ""))
          .map((f) => ({ label: f.label, before: line(was?.values[f.key]), after: line(now.values[f.key]) })),
        html: renderMarkdown(now.body, await getLinkIndex(), page.game),
        diff: pageDiff(before, after),
        problems: base.canReview ? problemsIn(page.file, after) : [],
      },
      failed: null,
    };
  } catch (err) {
    console.error("[proposal]", err);
    return { ...base, content: null, failed: err instanceof ProposalError ? err.message : "Couldn't get the text from GitHub. Try again in a moment." };
  }
}

export async function action({ request, params }: Route.ActionArgs): Promise<{ error: string } | null> {
  const { p, mine, viewer } = await open(request, params.id);
  const form = await request.formData();
  const intent = field(form, "intent");
  const note = field(form, "note");
  const cfg = githubConfig()!;
  try {
    if (intent === "withdraw") {
      if (!mine || viewer.edit == null) throw data(null, { status: 403 });
      await close(db, cfg, p.id, { reviewerId: null, note: "" });
      return null;
    }
    if (!viewer.admin) throw data(null, { status: 403 });
    const reviewerId = await actingUserId(viewer);
    if (intent === "ask") await askForChange(db, cfg, p.id, { reviewerId, note });
    else if (intent === "decline") {
      if (!note) return { error: "Say why in a few words, so the author knows." };
      await close(db, cfg, p.id, { reviewerId, note });
    } else if (intent === "publish") {
      await freshen();
      const { mainSha } = await publish(db, cfg, p.id, {
        seenHead: field(form, "head"),
        reviewerId,
        current: (file) => new StagedIO().read(file),
        check: problemsIn,
      });
      // It is published from here on; the webhook brings it to the site if this doesn't.
      await freshen(mainSha).catch((err) => console.error(`[proposal] sync after publishing failed: ${err}`));
    }
    return null;
  } catch (err) {
    if (err instanceof Response || !(err instanceof Error)) throw err;
    if (err instanceof ProposalError) return { error: err.message };
    console.error("[proposal]", err);
    return { error: `That didn't work: ${err.message}` };
  }
}

export default function ProposalPage({ loaderData: p }: Route.ComponentProps) {
  const result = useActionData<typeof action>();
  return (
    <div className="admin">
      <p className="admin-hint">{p.reviews ? <Link to="/admin/review">‹ Review queue</Link> : <Link to="/proposals">‹ My proposals</Link>}</p>
      <h1 className="admin-title">
        {p.isNew ? "New page: " : ""}
        {p.title}
      </h1>
      <p className="proposal-facts">
        <span className={`proposal-state proposal-${p.state}`}>{stateLabel(p)}</span>
        <span>
          {p.author ? (
            <>
              by <a href={`https://github.com/${p.author.login}`}>{p.author.login}</a>
            </>
          ) : (
            "by someone who left"
          )}
          , {day(p.at)}
        </span>
        {p.pull && <a href={p.pull}>On GitHub</a>}
        {!(p.isNew && p.state !== "merged") && <Link to={p.href}>The page</Link>}
      </p>
      {p.summary && <p>“{p.summary}”</p>}

      {p.sent && p.state === "open" && (
        <p className="admin-ok" role="status">
          Sent. A maintainer will read it; until then you can keep changing it.
        </p>
      )}
      {p.note && (
        <div className={p.state === "closed" ? "admin-error" : "admin-ok"}>
          <strong>{p.reviewer ?? "A maintainer"}</strong> {p.state === "closed" ? "didn't publish this:" : "asks for a change:"}
          <p className="proposal-note">{p.note}</p>
        </div>
      )}
      {p.outdated && (
        <p className="admin-error">
          The page changed since this was written. {p.canEdit && "Open it in the editor to put the change onto the newest version, then save."}
        </p>
      )}
      {!!p.content?.problems.length && (
        <div className="admin-error">
          The check found something to fix before this can be published:
          <ul>
            {p.content.problems.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      <ErrorNote error={p.failed ?? result?.error} />

      {(p.canEdit || p.canWithdraw || p.canReview) && (
        <div className="proposal-actions">
          {p.canReview && p.content && (
            <Form method="post">
              {/* Publishes what is on this screen, or nothing. */}
              <input type="hidden" name="head" value={p.head} />
              <SubmitButton name="intent" value="publish" busy="Publishing…">
                Publish
              </SubmitButton>
            </Form>
          )}
          {p.canEdit && (
            <Link className="admin-button admin-button-quiet" to={p.editUrl}>
              Edit
            </Link>
          )}
          {p.canWithdraw && (
            <Form
              method="post"
              onSubmit={(e) => {
                if (!window.confirm("Withdraw this proposal? It won't be published.")) e.preventDefault();
              }}
            >
              <SubmitButton className="admin-button-quiet" name="intent" value="withdraw" busy="Withdrawing…">
                Withdraw
              </SubmitButton>
            </Form>
          )}
          {p.canReview && (
            <details>
              <summary className="admin-button admin-button-quiet">Send back…</summary>
              <Form method="post" className="admin-form">
                <label className="admin-field">
                  Message to the author
                  <textarea name="note" required maxLength={1000} rows={3} />
                  <span className="admin-hint">Also posted on GitHub, where anyone can read it.</span>
                </label>
                <div className="admin-row">
                  <SubmitButton name="intent" value="ask" busy="Sending…">
                    Ask for a change
                  </SubmitButton>
                  <SubmitButton className="admin-button-quiet" name="intent" value="decline" busy="Declining…">
                    Decline
                  </SubmitButton>
                </div>
              </Form>
            </details>
          )}
        </div>
      )}

      {p.content && (
        <>
          <h2>What changes</h2>
          {!p.isNew && <DiffView diff={p.content.diff} />}
          {p.isNew && <p>Everything: this page doesn't exist yet.</p>}

          <h2>The page after it</h2>
          {p.content.details.length > 0 && (
            <dl className="proposal-details">
              {p.content.details.map((d) => (
                <div key={d.label}>
                  <dt>{d.label}</dt>
                  <dd>
                    {d.before && (
                      <>
                        <del>{d.before}</del>{" "}
                      </>
                    )}
                    {d.after || "empty"}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <Html className="article proposal-page" html={p.content.html} />
        </>
      )}
    </div>
  );
}
