import fs from "node:fs";
import path from "node:path";

// Generators read and write content through this, so the same code can write straight to disk
// (CLI) or collect changes to commit to GitHub in one go (admin page).

/** Where content lives: CONTENT_DIR on the server (fetched from GitHub), the repo root locally. */
export function contentRoot(): string {
  return path.resolve(process.env.CONTENT_DIR ?? ".");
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

/** Collects writes in memory; reads see the staged version first. */
export class StagedIO implements ContentIO {
  readonly changes = new Map<string, string>();

  constructor(readonly root = contentRoot()) {}

  read(rel: string): string | null {
    return this.changes.get(rel) ?? readFrom(this.root, rel);
  }

  write(rel: string, content: string): void {
    // Unchanged files would only make empty commits noisier.
    if (readFrom(this.root, rel) === content) this.changes.delete(rel);
    else this.changes.set(rel, content);
  }

  files(): { path: string; content: string }[] {
    return [...this.changes].map(([p, content]) => ({ path: p, content }));
  }
}
