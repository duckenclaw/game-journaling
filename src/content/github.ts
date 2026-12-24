import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as tar from "tar";
import { EditConflictError, type StagedFile } from "./io.js";

// The pages live on GitHub: people push to it, the server pulls lib/ from it, and the admin
// page commits to it. Needs a fine-grained token with Contents read/write on the repo.

export interface GitHubConfig {
  token: string;
  repo: string; // "owner/name"
  branch: string;
}

export function githubConfig(): GitHubConfig | null {
  const { GITHUB_TOKEN: token, GITHUB_REPO: repo } = process.env;
  if (!token || !repo) return null;
  return { token, repo, branch: process.env.GITHUB_BRANCH || "main" };
}

class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function gh<T>(cfg: GitHubConfig, method: string, route: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://api.github.com/repos/${cfg.repo}${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: "application/vnd.github+json",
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
  return (await res.json()) as T;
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
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const parent = await remoteHeadSha(cfg);
    const parentCommit = await gh<{ tree: { sha: string } }>(cfg, "GET", `/git/commits/${parent}`);
    await assertUnchanged(cfg, parentCommit.tree.sha, files);
    const tree = await gh<{ sha: string }>(cfg, "POST", "/git/trees", {
      base_tree: parentCommit.tree.sha,
      tree: files.map((f) => ({ path: f.path, mode: "100644", type: "blob", content: f.content })),
    });
    const commit = await gh<{ sha: string }>(cfg, "POST", "/git/commits", { message, tree: tree.sha, parents: [parent] });
    try {
      await gh(cfg, "PATCH", `/git/refs/heads/${cfg.branch}`, { sha: commit.sha, force: false });
      return commit.sha;
    } catch (err) {
      if (attempt === 0 && err instanceof GitHubError && err.status === 422) continue;
      throw err;
    }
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
    headers: { Authorization: `Bearer ${cfg.token}`, "User-Agent": "game-journaling-wiki" },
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
