import { blobSha, githubConfig } from "../../src/content/github.js";
import type { StagedIO } from "../../src/content/io.js";
import { readPage, type EditablePage, type PageAddress } from "../../src/content/page-file.js";
import { mechanicFileContent } from "../../src/content/templates.js";
import { carryOver } from "../../src/proposals/page-diff.js";
import { isOutdated, originalText, proposedText, type Proposal } from "../../src/proposals/proposals.js";
import { toSlug } from "../../src/sync/wiki-link.js";

export const pageTitle = (page: PageAddress) => page.slug.split("/").at(-1)!.replace(/-/g, " ");

export interface OpenedPage {
  /** The file the edit is written into. */
  raw: string;
  /** Says exactly what was opened, to notice when that changed. */
  base: string;
  /** What the form starts with. */
  start: EditablePage;
  /** The page as it is now, when the proposal and the page changed the same lines. */
  theirs?: EditablePage;
  /** The proposal was moved onto a newer version of the page. */
  carried?: boolean;
}

/** The page to edit; for a mechanic nobody wrote yet, the template. Null when there's no such page. */
export function openPage(page: PageAddress, io: StagedIO): OpenedPage | null {
  const raw = io.read(page.file);
  if (raw != null) return { raw, base: blobSha(raw), start: readPage(raw, page.kind) };
  if (page.kind !== "mechanics" || toSlug(page.slug) !== page.slug) return null;
  const template = mechanicFileContent({ title: pageTitle(page) }, io);
  return { raw: template, base: "", start: readPage(template, page.kind) };
}

/** An open proposal to go on with, on top of the page as it is now. */
export async function openProposal(p: Proposal, page: PageAddress, io: StagedIO): Promise<OpenedPage> {
  const cfg = githubConfig()!;
  const current = io.read(page.file);
  const proposed = await proposedText(cfg, p);
  const base = `${p.headSha}:${current == null ? "" : blobSha(current)}`;
  const start = readPage(proposed, page.kind);
  if (current == null || !isOutdated(p, current)) return { raw: proposed, base, start };
  const carried = carryOver(await originalText(cfg, p), proposed, current);
  if (carried != null) return { raw: carried, base, start: readPage(carried, page.kind), carried: true };
  return { raw: current, base, start, theirs: readPage(current, page.kind) };
}
