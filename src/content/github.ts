import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as tar from "tar";
import { appTokens, readPrivateKey } from "./github-app.js";
import { EditConflictError, type StagedFile } from "./io.js";

// The pages live on GitHub: people push to it, the server pulls lib/ from it, and the admin
// page commits to it. That takes the wiki's GitHub App, or a fine-grained token for the repo; either
// needs Contents read/write, and Pull requests read/write for proposals.

export interface GitHubConfig {
  token: () => Promise<string>;
  repo: string; // "owner/name"
  branch: string;
}

export function githubConfig(): GitHubConfig | null {
  const { GITHUB_TOKEN: token, GITHUB_REPO: repo, GITHUB_APP_ID: appId, GITHUB_APP_PRIVATE_KEY: privateKey } = process.env;
  if (!repo) return null;
  const branch = process.env.GITHUB_BRANCH || "main";
  if (appId && privateKey) {
    // Kept between calls, so its token is too.
    appToken ??= appTokens({ appId: appId.trim(), privateKey: readPrivateKey(privateKey) }, repo);
    return { token: appToken, repo, branch };
  }
  return token ? { token: async () => token, repo, branch } : null;
}

/** Proposals need the App: pull requests made with a person's token would be that person's own. */
export const appConfigured = () => !!process.env.GITHUB_REPO && !!process.env.GITHUB_APP_ID && !!process.env.GITHUB_APP_PRIVATE_KEY;
let appToken: (() => Promise<string>) | undefined;

/** Who a commit is credited to. Without one, GitHub credits whoever the token belongs to. */
export interface CommitAuthor {
  name: string;
  email: string;
}

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request(cfg: GitHubConfig, method: string, route: string, body?: unknown, accept = "application/vnd.github+json"): Promise<Response> {
  const res = await fetch(`https://api.github.com/repos/${cfg.repo}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${await cfg.token()}`,
      Accept: accept,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "game-journaling-wiki",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new GitHubError(res.status, `GitHub ${method} ${route}: ${res.status} ${text.slice(0, 300)}`);
  }
  return res;
}

async function gh<T>(cfg: GitHubConfig, method: string, route: string, body?: unknown): Promise<T> {
  const res = await request(cfg, method, route, body);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export async function remoteHeadSha(cfg: GitHubConfig): Promise<string> {
  const ref = await gh<{ object: { sha: string } }>(cfg, "GET", `/git/ref/heads/${cfg.branch}`);
  return ref.object.sha;
}

/** The id Git gives a file with this content. */
export function blobSha(content: string): string {
  const bytes = Buffer.from(content, "utf-8");
  return crypto.createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

async function assertUnchanged(cfg: GitHubConfig, treeSha: string, files: StagedFile[]): Promise<void> {
  const { tree, truncated } = await gh<{ tree: { path: string; sha: string }[]; truncated: boolean }>(
    cfg,
    "GET",
    `/git/trees/${treeSha}?recursive=1`,
  );
  if (truncated) throw new Error("The repository is too large to check for conflicting edits");
  const current = new Map(tree.map((e) => [e.path, e.sha]));
  const changed = files.filter((f) => (current.get(f.path) ?? null) !== (f.base == null ? null : blobSha(f.base)));
  if (changed.length) throw new EditConflictError(changed.map((f) => f.path));
}

/** A commit holding the main branch's pages plus these files. No branch points at it yet. */
async function writeCommit(
  cfg: GitHubConfig,
  files: StagedFile[],
  message: string,
  author: CommitAuthor | undefined,
  parents: (main: string) => string[],
): Promise<{ sha: string; main: string }> {
  const main = await remoteHeadSha(cfg);
  const mainCommit = await gh<{ tree: { sha: string } }>(cfg, "GET", `/git/commits/${main}`);
  await assertUnchanged(cfg, mainCommit.tree.sha, files);
  const tree = await gh<{ sha: string }>(cfg, "POST", "/git/trees", {
    base_tree: mainCommit.tree.sha,
    tree: files.map((f) => ({ path: f.path, mode: "100644", type: "blob", content: f.content })),
  });
  const commit = await gh<{ sha: string }>(cfg, "POST", "/git/commits", { message, tree: tree.sha, parents: parents(main), ...(author && { author }) });
  return { sha: commit.sha, main };
}

/**
 * Commit files to the branch in one commit (Git Data API). If someone pushed in between
 * (a push), the ref update is rejected as non-fast-forward; rebuild on the new head once.
 * Every attempt first checks that the files still are what the edit started from, so a save
 * never overwrites someone else's change to the same file.
 */
export async function commitFiles(
  cfg: GitHubConfig,
  files: StagedFile[],
  message: string,
  author?: CommitAuthor,
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const { sha } = await writeCommit(cfg, files, message, author, (main) => [main]);
    try {
      await gh(cfg, "PATCH", `/git/refs/heads/${cfg.branch}`, { sha, force: false });
      return sha;
    } catch (err) {
      if (attempt === 0 && err instanceof GitHubError && err.status === 422) continue;
      throw err;
    }
  }
}

// ── Proposals: a branch and a pull request each ──

export interface PullRequest {
  number: number;
  title: string;
  html_url: string;
  state: "open" | "closed";
  merged_at: string | null;
  head: { sha: string; ref: string };
  user: { login: string } | null;
}

export const getPull = (cfg: GitHubConfig, number: number) => gh<PullRequest>(cfg, "GET", `/pulls/${number}`);

/** The newest hundred; more than that is nothing one person could review. */
export const openPulls = (cfg: GitHubConfig) => gh<PullRequest[]>(cfg, "GET", `/pulls?state=open&base=${encodeURIComponent(cfg.branch)}&per_page=100`);

export const pullFiles = async (cfg: GitHubConfig, number: number) =>
  (await gh<{ filename: string; status: string }[]>(cfg, "GET", `/pulls/${number}/files?per_page=100`)).map((f) => f.filename);

/** Put a file on a new branch and open a pull request for it. */
export async function openProposal(
  cfg: GitHubConfig,
  file: StagedFile,
  { branch, message, author, title, body }: { branch: string; message: string; author: CommitAuthor; title: string; body: string },
): Promise<{ number: number; head: string; main: string }> {
  const { sha, main } = await writeCommit(cfg, [file], message, author, (m) => [m]);
  await gh(cfg, "POST", "/git/refs", { ref: `refs/heads/${branch}`, sha });
  try {
    const pull = await gh<PullRequest>(cfg, "POST", "/pulls", { title, body, head: branch, base: cfg.branch, maintainer_can_modify: false });
    return { number: pull.number, head: sha, main };
  } catch (err) {
    await deleteBranch(cfg, branch);
    throw err;
  }
}

/**
 * Replace the proposed file. The new commit starts from today's main branch as well, so a proposal
 * that had fallen behind can be merged again: the person has just seen what changed and decided.
 */
export async function updateProposal(
  cfg: GitHubConfig,
  file: StagedFile,
  { branch, message, author, head, main: oldMain }: { branch: string; message: string; author?: CommitAuthor; head: string; main: string },
): Promise<{ head: string; main: string }> {
  const { sha, main } = await writeCommit(cfg, [file], message, author, (m) => (m === oldMain ? [head] : [head, m]));
  try {
    await gh(cfg, "PATCH", `/git/refs/heads/${branch}`, { sha, force: false });
  } catch (err) {
    if (err instanceof GitHubError && err.status === 422) throw new EditConflictError([file.path]);
    throw err;
  }
  return { head: sha, main };
}

/** Merge, but only if the pull request still is at the commit that was reviewed. Keeps the author's own commits. */
export const mergePull = (cfg: GitHubConfig, number: number, head: string, title: string) =>
  gh<{ sha: string }>(cfg, "PUT", `/pulls/${number}/merge`, { sha: head, merge_method: "merge", commit_title: title });

export const closePull = (cfg: GitHubConfig, number: number) => gh(cfg, "PATCH", `/pulls/${number}`, { state: "closed" });

export const commentOnPull = (cfg: GitHubConfig, number: number, body: string) => gh(cfg, "POST", `/issues/${number}/comments`, { body });

/** Tidying up: a branch that stays behind does no harm. */
export async function deleteBranch(cfg: GitHubConfig, branch: string): Promise<void> {
  await gh(cfg, "DELETE", `/git/refs/heads/${branch}`).catch((err) => console.error(`[github] couldn't delete ${branch}: ${err}`));
}

/** A file as it is in a commit, or null if it isn't there. */
export async function fileAt(cfg: GitHubConfig, file: string, sha: string): Promise<string | null> {
  try {
    const route = `/contents/${file.split("/").map(encodeURIComponent).join("/")}?ref=${sha}`;
    return await (await request(cfg, "GET", route, undefined, "application/vnd.github.raw+json")).text();
  } catch (err) {
    if (err instanceof GitHubError && err.status === 404) return null;
    throw err;
  }
}

/**
 * Replace `<dir>/lib` with lib/ from the branch's latest tarball. Extracts next to it first and
 * swaps at the end, so readers never see a half-written tree. Returns the commit sha.
 * A Git clone is left alone: swapping would throw away edits that aren't committed yet.
 */
export async function downloadContent(cfg: GitHubConfig, dir: string): Promise<string> {
  if (fs.existsSync(path.join(dir, ".git"))) throw new Error(`${path.resolve(dir)} is a Git clone; use "git pull" there`);
  const sha = await remoteHeadSha(cfg);
  // The API redirects to codeload with a short-lived token in the URL, so the redirect
  // works without forwarding our Authorization header.
  const res = await fetch(`https://api.github.com/repos/${cfg.repo}/tarball/${sha}`, {
    headers: { Authorization: `Bearer ${await cfg.token()}`, "User-Agent": "game-journaling-wiki" },
  });
  if (!res.ok || !res.body) throw new Error(`GitHub tarball: ${res.status}`);

  const next = `${dir}.next`;
  fs.rmSync(next, { recursive: true, force: true });
  fs.mkdirSync(next, { recursive: true });
  await pipeline(
    Readable.fromWeb(res.body as never),
    tar.x({
      cwd: next,
      strip: 1, // drop the "<owner>-<repo>-<sha>/" folder
      // Pages are plain files. A link could point the server at one of its own files.
      filter: (p, entry) =>
        /^[^/]+\/lib(\/|$)/.test(p) && "type" in entry && ["File", "OldFile", "ContiguousFile", "Directory"].includes(entry.type),
    }),
  );
  if (!fs.existsSync(path.join(next, "lib"))) throw new Error("GitHub tarball had no lib/ folder");

  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, "lib");
  const old = path.join(dir, "lib.old");
  fs.rmSync(old, { recursive: true, force: true });
  if (fs.existsSync(target)) fs.renameSync(target, old);
  fs.renameSync(path.join(next, "lib"), target);
  fs.rmSync(old, { recursive: true, force: true });
  fs.rmSync(next, { recursive: true, force: true });
  return sha;
}
