import crypto from "node:crypto";
import { blobSha } from "../src/content/github.js";

// As much of GitHub as the wiki uses, in memory: files, commits, branches, pull requests and merging.
// Merges file by file, which is stricter than Git.

type Files = Map<string, string>;
interface Commit {
  files: Files;
  parents: string[];
  message: string;
  author?: { name: string; email: string };
}
interface Pull {
  number: number;
  title: string;
  body: string;
  branch: string;
  head: string;
  state: "open" | "closed";
  merged: boolean;
}

export class FakeGitHub {
  readonly commits = new Map<string, Commit>();
  readonly branches = new Map<string, string>();
  readonly pulls: Pull[] = [];
  readonly comments: { pull: number; body: string }[] = [];
  readonly tokens: string[] = [];
  private readonly trees = new Map<string, Files>();
  private n = 0;

  constructor(files: Record<string, string>) {
    this.branches.set("main", this.commit(new Map(Object.entries(files)), [], "start"));
  }

  private id = () => crypto.createHash("sha1").update(`${++this.n}`).digest("hex");
  private commit(files: Files, parents: string[], message: string, author?: Commit["author"]): string {
    const sha = this.id();
    this.commits.set(sha, { files, parents, message, author });
    return sha;
  }

  main = () => this.commits.get(this.branches.get("main")!)!;

  /** Somebody pushes to a branch on GitHub itself. */
  push(files: Record<string, string>, branch = "main") {
    const parent = this.branches.get(branch)!;
    this.branches.set(branch, this.commit(new Map([...this.commits.get(parent)!.files, ...Object.entries(files)]), [parent], "push"));
  }

  private isIn(ancestor: string, sha: string): boolean {
    return ancestor === sha || this.commits.get(sha)!.parents.some((p) => this.isIn(ancestor, p));
  }
  /** Newest commit of main that the branch already has. */
  private base(head: string): string {
    let sha = this.branches.get("main")!;
    while (!this.isIn(sha, head)) sha = this.commits.get(sha)!.parents[0];
    return sha;
  }
  private changed(pull: Pull): string[] {
    const head = this.commits.get(this.headOf(pull))!.files;
    const base = this.commits.get(this.base(this.headOf(pull)))!.files;
    return [...head.keys()].filter((f) => head.get(f) !== base.get(f));
  }
  private headOf = (p: Pull) => (p.state === "open" ? (this.branches.get(p.branch) ?? p.head) : p.head);

  /** The merge button. */
  merge(number: number, sha?: string): { status: number; sha?: string } {
    const pull = this.pulls.find((p) => p.number === number)!;
    const head = this.headOf(pull);
    if (pull.state !== "open") return { status: 405 };
    if (sha && sha !== head) return { status: 409 };
    const base = this.commits.get(this.base(head))!.files;
    const main = this.main().files;
    const changed = this.changed(pull);
    if (changed.some((f) => main.get(f) !== base.get(f))) return { status: 405 };
    const files = new Map([...main, ...changed.map((f) => [f, this.commits.get(head)!.files.get(f)!] as const)]);
    const merged = this.commit(files, [this.branches.get("main")!, head], pull.title);
    this.branches.set("main", merged);
    Object.assign(pull, { head, state: "closed", merged: true });
    return { status: 200, sha: merged };
  }
  close(number: number) {
    const pull = this.pulls.find((p) => p.number === number)!;
    Object.assign(pull, { head: this.headOf(pull), state: "closed" });
  }

  private show = (p: Pull) => ({
    number: p.number,
    title: p.title,
    html_url: `https://github.com/o/r/pull/${p.number}`,
    state: p.state,
    merged_at: p.merged ? "2026-12-24T00:00:00Z" : null,
    head: { sha: this.headOf(p), ref: p.branch },
    user: { login: "wiki[bot]" },
  });

  /** Answers a request to api.github.com/repos/<owner>/<name>…, or null if it's for something else. */
  answer(url: string, init: RequestInit = {}): Response | null {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname !== "api.github.com") return null;
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : {};
    const reply = (value: unknown, status = 200) => (status === 204 ? new Response(null, { status }) : Response.json(value, { status }));
    const fail = (status: number, message = "no") => reply({ message }, status);

    if (method === "POST" && /^\/app\/installations\/\d+\/access_tokens$/.test(pathname)) {
      this.tokens.push(new Headers(init.headers).get("authorization")!);
      return reply({ token: `app-token-${this.tokens.length}`, expires_at: new Date(Date.now() + 3_600_000).toISOString() }, 201);
    }
    const route = decodeURIComponent(pathname.match(/^\/repos\/[^/]+\/[^/]+(\/.*)?$/)?.[1] ?? "");
    const is = (m: string, pattern: RegExp) => (m === method ? route.match(pattern) : null);
    let m: RegExpMatchArray | null;

    if (is("GET", /^\/installation$/)) return reply({ id: 1 });
    if ((m = is("GET", /^\/git\/ref\/heads\/(.+)$/))) return this.branches.has(m[1]) ? reply({ object: { sha: this.branches.get(m[1]) } }) : fail(404);
    if ((m = is("GET", /^\/git\/commits\/(\w+)$/))) return reply({ tree: { sha: m[1] } });
    if ((m = is("GET", /^\/git\/trees\/(\w+)$/))) {
      return reply({ truncated: false, tree: [...this.commits.get(m[1])!.files].map(([path, c]) => ({ path, sha: blobSha(c) })) });
    }
    if (is("POST", /^\/git\/trees$/)) {
      const sha = this.id();
      this.trees.set(sha, new Map([...this.commits.get(body.base_tree)!.files, ...body.tree.map((f: { path: string; content: string }) => [f.path, f.content])]));
      return reply({ sha }, 201);
    }
    if (is("POST", /^\/git\/commits$/)) return reply({ sha: this.commit(this.trees.get(body.tree)!, body.parents, body.message, body.author) }, 201);
    if (is("POST", /^\/git\/refs$/)) {
      this.branches.set(body.ref.replace("refs/heads/", ""), body.sha);
      return reply({}, 201);
    }
    if ((m = is("PATCH", /^\/git\/refs\/heads\/(.+)$/))) {
      if (!this.branches.has(m[1]) || !this.isIn(this.branches.get(m[1])!, body.sha)) return fail(422, "Update is not a fast forward");
      this.branches.set(m[1], body.sha);
      return reply({});
    }
    if ((m = is("DELETE", /^\/git\/refs\/heads\/(.+)$/))) return this.branches.delete(m[1]) ? reply(null, 204) : fail(422);
    if (is("GET", /^\/pulls$/)) return reply(this.pulls.filter((p) => p.state === "open").map(this.show));
    if (is("POST", /^\/pulls$/)) {
      const pull: Pull = { number: this.pulls.length + 1, title: body.title, body: body.body, branch: body.head, head: this.branches.get(body.head)!, state: "open", merged: false };
      this.pulls.push(pull);
      return reply(this.show(pull), 201);
    }
    if ((m = is("GET", /^\/pulls\/(\d+)$/))) return reply(this.show(this.pulls[Number(m[1]) - 1]));
    if ((m = is("PATCH", /^\/pulls\/(\d+)$/))) return this.close(Number(m[1])), reply({});
    if ((m = is("GET", /^\/pulls\/(\d+)\/files$/))) return reply(this.changed(this.pulls[Number(m[1]) - 1]).map((filename) => ({ filename, status: "modified" })));
    if ((m = is("PUT", /^\/pulls\/(\d+)\/merge$/))) {
      const { status, sha } = this.merge(Number(m[1]), body.sha);
      return status === 200 ? reply({ sha, merged: true }) : fail(status);
    }
    if ((m = is("POST", /^\/issues\/(\d+)\/comments$/))) return this.comments.push({ pull: Number(m[1]), body: body.body }), reply({}, 201);
    if ((m = is("GET", /^\/contents\/(.+)$/))) {
      const text = this.commits.get(searchParams.get("ref")!)?.files.get(m[1]);
      return text === undefined ? fail(404) : new Response(text);
    }
    return fail(500, `fake GitHub doesn't know ${method} ${route}`);
  }
}
