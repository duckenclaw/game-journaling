import fs from "node:fs";
import path from "node:path";

// Generators read and write content through this, so the same code can write straight to disk
// (CLI) or collect changes to commit to GitHub in one go (admin page).

/**
 * Where the pages are: the folder that holds lib/. On the server, pages pulled from GitHub are
 * kept there; on a laptop it's a clone of the pages repo.
 */
export function contentRoot(): string {
  return path.resolve(process.env.CONTENT_DIR || ".");
}

/**
 * A sync makes the database match the files, so an empty or missing lib/ would delete
 * everything. Refuse rather than wipe the wiki.
 */
export function assertHasPages(root = contentRoot()): void {
  const games = path.join(root, "lib/games");
  if (fs.existsSync(games) && fs.readdirSync(games).some((f) => f.endsWith(".md"))) return;
  throw new Error(`No game files under ${games}. Set CONTENT_DIR to a clone of the pages repo`);
}

export interface ContentIO {
  /** File contents by path relative to the content root ("lib/games/Neva.md"), or null. */
  read(rel: string): string | null;
  write(rel: string, content: string): void;
}

function readFrom(root: string, rel: string): string | null {
  try {
    return fs.readFileSync(path.join(root, rel), "utf-8");
  } catch {
    return null;
  }
}

/** Reads and writes files directly. */
export function fsIO(root = contentRoot()): ContentIO {
  return {
    read: (rel) => readFrom(root, rel),
    write: (rel, content) => {
      const file = path.join(root, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, "utf-8");
    },
  };
}

export interface StagedFile {
  path: string;
  content: string;
  /** The file as it was when this edit started, or null if it didn't exist. */
  base: string | null;
}

/** Someone else changed a file between reading it and saving it. */
export class EditConflictError extends Error {
  constructor(paths: string[]) {
    super(`${paths.join(", ")} changed while you were editing. Nothing was saved; reload and try again`);
  }
}

/**
 * Collects writes in memory; reads see the staged version first. Remembers what each file held
 * when it was first touched, so saving can tell whether it changed in the meantime.
 */
export class StagedIO implements ContentIO {
  readonly changes = new Map<string, string>();
  private readonly bases = new Map<string, string | null>();

  constructor(readonly root = contentRoot()) {}

  read(rel: string): string | null {
    return this.changes.get(rel) ?? this.base(rel);
  }

  private base(rel: string): string | null {
    if (!this.bases.has(rel)) this.bases.set(rel, readFrom(this.root, rel));
    return this.bases.get(rel)!;
  }

  write(rel: string, content: string): void {
    // Unchanged files would only make empty commits noisier.
    if (this.base(rel) === content) this.changes.delete(rel);
    else this.changes.set(rel, content);
  }

  files(): StagedFile[] {
    return [...this.changes].map(([p, content]) => ({ path: p, content, base: this.base(p) }));
  }
}
