import crypto from "node:crypto";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  blobSha,
  closePull,
  commentOnPull,
  deleteBranch,
  fileAt,
  getPull,
  GitHubError,
  mergePull,
  openProposal,
  openPulls,
  pullFiles,
  updateProposal,
  type CommitAuthor,
  type GitHubConfig,
  type PullRequest,
} from "../content/github.js";
import { EditConflictError, type StagedFile } from "../content/io.js";
import { pageAddress } from "../content/page-file.js";
import type { Database } from "../db/index.js";
import { proposals, users } from "../db/schema.js";

// Edits by people who can't publish yet. Each is a branch and a pull request on the pages repo, made
// by the wiki and credited to the person. A maintainer publishes or declines it on the site or on
// GitHub; refreshProposals() notices what happened over there.

export const MAX_OPEN = 5;
const MAX_NOTE = 1000;

/** A reason to refuse that the person can read. */
export class ProposalError extends Error {}

const author = alias(users, "author");
const reviewer = alias(users, "reviewer");
const columns = {
  proposal: proposals,
  author: { id: author.id, handle: author.handle, login: author.githubLogin, name: author.displayName },
  reviewer: reviewer.githubLogin,
};
const select = (db: Database) =>
  db.select(columns).from(proposals).leftJoin(author, eq(author.id, proposals.authorId)).leftJoin(reviewer, eq(reviewer.id, proposals.reviewerId));

type Row = Awaited<ReturnType<typeof select>>[number];
export type Proposal = Row["proposal"] & { author: Row["author"]; reviewer: string | null };
const flat = (r: Row): Proposal => ({ ...r.proposal, author: r.author, reviewer: r.reviewer });

export async function getProposal(db: Database, id: number): Promise<Proposal | null> {
  if (!Number.isSafeInteger(id) || id < 1 || id > 2 ** 31 - 1) return null;
  const [row] = await select(db).where(eq(proposals.id, id));
  return row ? flat(row) : null;
}

/** The person's own proposal for a page that is still waiting. */
export async function openProposalFor(db: Database, authorId: number, address: string): Promise<Proposal | null> {
  const [row] = await select(db).where(and(eq(proposals.authorId, authorId), eq(proposals.address, address), eq(proposals.state, "open")));
  return row ? flat(row) : null;
}

export const proposalsBy = async (db: Database, authorId: number) =>
  (await select(db).where(eq(proposals.authorId, authorId)).orderBy(desc(proposals.updatedAt)).limit(100)).map(flat);

/** The review queue: longest waiting first, with how many of each person's edits were published before. */
export async function openQueue(db: Database) {
  const [rows, published] = await Promise.all([
    select(db).where(eq(proposals.state, "open")).orderBy(proposals.createdAt),
    db.select({ id: proposals.authorId, n: count() }).from(proposals).where(eq(proposals.state, "merged")).groupBy(proposals.authorId),
  ]);
  return rows.map((r) => ({ ...flat(r), publishedBefore: published.find((p) => p.id === r.proposal.authorId)?.n ?? 0 }));
}

export async function countOpen(db: Database, authorId?: number): Promise<number> {
  const [{ n }] = await db
    .select({ n: count() })
    .from(proposals)
    .where(and(eq(proposals.state, "open"), authorId === undefined ? undefined : eq(proposals.authorId, authorId)));
  return n;
}

export const proposalFile = (p: Pick<Proposal, "address">) => pageAddress(p.address)!.file;

/** The proposed page, as it is in the version we know about. */
export async function proposedText(cfg: GitHubConfig, p: Proposal): Promise<string> {
  const text = await fileAt(cfg, proposalFile(p), p.headSha);
  if (text == null) throw new ProposalError("The proposed text isn't on GitHub any more.");
  return text;
}

/** The page as it was when the proposal was written; empty for a new page. */
export const originalText = async (cfg: GitHubConfig, p: Proposal) => (p.baseBlob ? ((await fileAt(cfg, proposalFile(p), p.mainSha)) ?? "") : "");

/** The page was changed since the proposal was written, so its text would undo that. `current` is the page now. */
export const isOutdated = (p: Pick<Proposal, "baseBlob">, current: string | null) => p.baseBlob !== (current == null ? "" : blobSha(current));

/** Text from the form, made safe for GitHub: it must not notify people, or close issues by naming them. */
const plain = (text: string) => text.replace(/\s+/g, " ").trim().replace(/[@#](?=\w)/g, "$&\u200b");

// One at a time, so two quick clicks can't get past the limit or make two pull requests.
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

export interface Edit {
  address: string;
  title: string;
  summary: string;
  file: StagedFile;
}

const message = (e: Edit, isNew: boolean) => `${isNew ? "Add" : "Edit"} ${plain(e.title)}${e.summary && `: ${plain(e.summary)}`}`;
const baseBlob = (file: StagedFile) => (file.base == null ? "" : blobSha(file.base));

/** Send a new edit for review. */
export function propose(
  db: Database,
  cfg: GitHubConfig,
  by: { id: number; login: string } & CommitAuthor,
  edit: Edit,
  siteUrl: string,
): Promise<number> {
  return oneAtATime(async () => {
    if (await openProposalFor(db, by.id, edit.address)) throw new ProposalError("You already have an open proposal for this page. Reload to change that one.");
    if ((await countOpen(db, by.id)) >= MAX_OPEN) {
      await refreshProposals(db, cfg); // some may have been dealt with on GitHub
      if ((await countOpen(db, by.id)) >= MAX_OPEN) {
        throw new ProposalError(`You have ${MAX_OPEN} proposals waiting, which is the most at once. Your text is kept here; send it when one of them has been reviewed.`);
      }
    }
    const isNew = edit.file.base == null;
    const branch = `proposal/${by.id}-${crypto.randomBytes(5).toString("hex")}`;
    const subject = message(edit, isNew);
    const { number, head, main } = await openProposal(cfg, edit.file, {
      branch,
      message: subject,
      author: { name: by.name, email: by.email },
      title: subject,
      body: `Proposed on [the wiki](${siteUrl}) by [${by.login}](https://github.com/${by.login}). It can be reviewed [there](${siteUrl}/admin/review) or here.`,
    });
    const [row] = await db
      .insert(proposals)
      .values({
        authorId: by.id,
        address: edit.address,
        title: edit.title,
        summary: edit.summary || null,
        isNew,
        branch,
        pull: number,
        headSha: head,
        mainSha: main,
        baseBlob: baseBlob(edit.file),
      })
      .returning({ id: proposals.id });
    return row.id;
  });
}

/** Change an open proposal, by its author or a maintainer. `seenHead` is the version they were editing. */
export function revise(db: Database, cfg: GitHubConfig, id: number, seenHead: string, by: CommitAuthor | undefined, edit: Edit, keepNote = false): Promise<void> {
  return oneAtATime(async () => {
    const p = await stillOpen(db, cfg, id);
    if (p.headSha !== seenHead) throw new EditConflictError([edit.file.path]);
    const { head, main } = await updateProposal(cfg, edit.file, { branch: p.branch, message: message(edit, p.isNew), author: by, head: p.headSha, main: p.mainSha });
    await db
      .update(proposals)
      .set({
        title: edit.title,
        summary: edit.summary || p.summary,
        isNew: edit.file.base == null,
        headSha: head,
        mainSha: main,
        baseBlob: baseBlob(edit.file),
        updatedAt: sql`now()`,
        ...(keepNote ? {} : { note: null }), // the author answered it
      })
      .where(eq(proposals.id, id));
  });
}

/** The proposal as GitHub has it now, or an explanation of why nothing can be done with it. */
async function stillOpen(db: Database, cfg: GitHubConfig, id: number): Promise<Proposal> {
  const known = await getProposal(db, id);
  if (known?.state === "open") await update(db, known, await getPull(cfg, known.pull));
  const p = await getProposal(db, id);
  if (!p) throw new ProposalError("This proposal doesn't exist.");
  if (p.state !== "open") throw new ProposalError(p.state === "merged" ? "This proposal was already published." : "This proposal was already closed.");
  return p;
}

/**
 * Publish a proposal exactly as it was reviewed: refused if it, or the page it changes, is no longer
 * what the reviewer saw. `current` and `check` look at the pages as they are now.
 */
export function publish(
  db: Database,
  cfg: GitHubConfig,
  id: number,
  { seenHead, reviewerId, current, check }: { seenHead: string; reviewerId: number | null; current: (file: string) => string | null; check: (file: string, text: string) => string[] },
): Promise<{ mainSha: string; proposal: Proposal }> {
  return oneAtATime(async () => {
    const p = await stillOpen(db, cfg, id);
    if (p.headSha !== seenHead) throw new ProposalError("The proposal changed while you were reading it. Have another look, then publish.");
    const file = proposalFile(p);
    if (isOutdated(p, current(file))) throw new ProposalError("The page changed since this was written. Open it in the editor to bring it up to date first.");
    // Only people with access to the repo could have added more to the branch.
    const files = await pullFiles(cfg, p.pull);
    if (files.length !== 1 || files[0] !== file) throw new ProposalError("This pull request also changes other files, so review it on GitHub.");
    const problems = check(file, await proposedText(cfg, p));
    if (problems.length) throw new ProposalError(`The check found something to fix first: ${problems.join("; ")}`);
    let sha: string;
    try {
      ({ sha } = await mergePull(cfg, p.pull, p.headSha, `${p.isNew ? "Add" : "Edit"} ${plain(p.title)} (PR ${p.pull})`));
    } catch (err) {
      if (err instanceof GitHubError && [405, 409].includes(err.status)) {
        throw new ProposalError(`GitHub didn't merge it, so nothing was published. ${err.message.includes("rule") ? "The wiki's GitHub App must be allowed to bypass the rule that protects main." : "Reload and try again."}`);
      }
      throw err;
    }
    await db.update(proposals).set({ state: "merged", reviewerId, note: null, updatedAt: sql`now()` }).where(eq(proposals.id, id));
    await deleteBranch(cfg, p.branch);
    return { mainSha: sha, proposal: p };
  });
}

/** Close without publishing: declined with a reason by a maintainer, or withdrawn by the author. */
export function close(db: Database, cfg: GitHubConfig, id: number, { reviewerId, note }: { reviewerId: number | null; note: string }): Promise<void> {
  return oneAtATime(async () => {
    const p = await stillOpen(db, cfg, id);
    const text = note.trim().slice(0, MAX_NOTE);
    if (text) await commentOnPull(cfg, p.pull, text);
    await closePull(cfg, p.pull);
    await db.update(proposals).set({ state: "closed", reviewerId, note: text || null, updatedAt: sql`now()` }).where(eq(proposals.id, id));
    await deleteBranch(cfg, p.branch);
  });
}

/** Ask the author to change something; the proposal stays open. */
export function askForChange(db: Database, cfg: GitHubConfig, id: number, { reviewerId, note }: { reviewerId: number | null; note: string }): Promise<void> {
  return oneAtATime(async () => {
    const p = await stillOpen(db, cfg, id);
    const text = note.trim().slice(0, MAX_NOTE);
    if (!text) throw new ProposalError("Write what should change.");
    await commentOnPull(cfg, p.pull, text);
    await db.update(proposals).set({ note: text, reviewerId, updatedAt: sql`now()` }).where(eq(proposals.id, id));
  });
}

/** Take over what happened to one pull request on GitHub. */
async function update(db: Database, p: Pick<Proposal, "id" | "headSha">, pull: PullRequest): Promise<void> {
  const state = pull.state === "open" ? "open" : pull.merged_at ? "merged" : "closed";
  if (state === "open" && pull.head.sha === p.headSha) return;
  await db.update(proposals).set({ state, headSha: pull.head.sha, updatedAt: sql`now()` }).where(eq(proposals.id, p.id));
}

/** Catch up with GitHub. Returns the open pull requests that weren't made on the site. */
export async function refreshProposals(db: Database, cfg: GitHubConfig): Promise<PullRequest[]> {
  const [pulls, rows] = await Promise.all([
    openPulls(cfg),
    db.select({ id: proposals.id, pull: proposals.pull, headSha: proposals.headSha }).from(proposals).where(eq(proposals.state, "open")),
  ]);
  for (const row of rows) await update(db, row, pulls.find((p) => p.number === row.pull) ?? (await getPull(cfg, row.pull)));
  const mine = new Set(rows.map((r) => r.pull));
  return pulls.filter((p) => !mine.has(p.number) && !p.head.ref.startsWith("proposal/"));
}
