import type { DiffLine } from "../../src/proposals/page-diff.js";

const LABELS = { same: undefined, old: "Removed", new: "Added" };

/** Removed and added lines of a page's file. */
export function DiffView({ diff }: { diff: DiffLine[][] | null }) {
  if (!diff) return <p>The two versions are too different to compare here. See the changes on GitHub.</p>;
  if (!diff.length) return <p>Nothing is different.</p>;
  return (
    <div className="diff">
      {diff.map((group, g) => (
        <div key={g} className="diff-group">
          {group.map((line, i) => (
            <div key={i} className={`diff-line diff-${line.kind}`}>
              {LABELS[line.kind] && <span className="visually-hidden">{LABELS[line.kind]}: </span>}
              {line.parts.map((p, n) => (p.changed ? <mark key={n}>{p.text}</mark> : <span key={n}>{p.text}</span>))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
