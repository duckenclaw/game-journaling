import type { Route } from "./+types/review";
import { AdminShell, adminLinks, adminMeta, ErrorNote } from "../../admin/ui";
import { ProposalList } from "../../components/ProposalList";
import { proposalsEnabled, requireAdmin } from "../../lib/auth.server";
import { freshen, StagedIO } from "../../lib/content.server";
import { githubConfig } from "../../../src/content/github.js";
import { db } from "../../../src/db/index.js";
import { isOutdated, openQueue, proposalFile, refreshProposals } from "../../../src/proposals/proposals.js";

export const links = adminLinks;
export const meta = () => adminMeta("Review");

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  if (!proposalsEnabled()) return { enabled: false, error: null, items: [], others: [] };
  let error: string | null = null;
  let others: { number: number; title: string; url: string; by: string }[] = [];
  try {
    await freshen();
    const pulls = await refreshProposals(db, githubConfig()!);
    others = pulls.map((p) => ({ number: p.number, title: p.title, url: p.html_url, by: p.user?.login ?? "someone" }));
  } catch (err) {
    console.error("[review]", err);
    error = `Couldn't ask GitHub for news, so this list may be behind: ${err instanceof Error ? err.message : err}`;
  }
  const io = new StagedIO();
  const items = (await openQueue(db)).map((p) => ({
    id: p.id,
    title: p.title,
    isNew: p.isNew,
    summary: p.summary,
    state: p.state,
    note: p.note,
    at: p.createdAt.toISOString(),
    by: `${p.author?.login ?? "someone who left"} (${p.publishedBefore ? `${p.publishedBefore} published before` : "first time"})`,
    outdated: isOutdated(p, io.read(proposalFile(p))),
  }));
  return { enabled: true, error, items, others };
}

export default function Review({ loaderData }: Route.ComponentProps) {
  const { enabled, error, items, others } = loaderData;
  return (
    <AdminShell title="Review">
      <ErrorNote error={error} />
      {!enabled ? (
        <p>Proposals are off: the wiki's GitHub App isn't set up yet. The README says how, under “The GitHub App”.</p>
      ) : items.length ? (
        <ProposalList items={items} />
      ) : (
        <p>Nothing is waiting.</p>
      )}
      {others.length > 0 && (
        <>
          <h2>Pull requests made on GitHub</h2>
          <p className="admin-hint">These are reviewed and merged there.</p>
          <ul>
            {others.map((p) => (
              <li key={p.number}>
                <a href={p.url}>{p.title}</a> by {p.by}
              </li>
            ))}
          </ul>
        </>
      )}
    </AdminShell>
  );
}
