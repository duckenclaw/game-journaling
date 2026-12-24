import { StagedIO } from "../../src/content/io.js";
import { mechanicFileContent, mechanicPath } from "../../src/content/templates.js";

// Links to the pages on GitHub, for anyone who wants to improve one. People without access to
// the repo get their own copy and a pull request from GitHub. Null when GITHUB_REPO isn't set.

const encodePath = (p: string) => p.split("/").map(encodeURIComponent).join("/");

function repoUrl(...parts: string[]): string | null {
  const repo = process.env.GITHUB_REPO;
  return repo ? ["https://github.com", repo, ...parts].join("/") : null;
}
const branch = () => process.env.GITHUB_BRANCH || "main";

export interface SourceLinks {
  edit: string;
  history: string;
}

export function sourceLinks(file: string | null): SourceLinks | null {
  const edit = file && repoUrl("edit", branch(), encodePath(file));
  const history = file && repoUrl("commits", branch(), encodePath(file));
  return edit && history ? { edit, history } : null;
}

/** GitHub's "new file" form, filled in from the mechanic template. */
export function newMechanicUrl(title: string): string | null {
  const url = repoUrl("new", branch());
  if (!url) return null;
  const query = new URLSearchParams({ filename: mechanicPath(title), value: mechanicFileContent({ title }, new StagedIO()) });
  return `${url}?${query}`;
}

export const pullUrl = (number: number) => repoUrl("pull", String(number));

export const contributeUrl = () => repoUrl("blob", branch(), "CONTRIBUTING.md");
