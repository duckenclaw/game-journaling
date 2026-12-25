import { Link } from "react-router";

export interface ProposalItem {
  id: number;
  title: string;
  isNew: boolean;
  summary: string | null;
  state: "open" | "merged" | "closed";
  note: string | null;
  at: string;
  /** For the review queue. */
  by?: string;
  outdated?: boolean;
}

/** What to call a proposal's state. */
export const stateLabel = (p: Pick<ProposalItem, "state" | "note">) =>
  p.state === "merged" ? "Published" : p.state === "closed" ? "Not published" : p.note ? "Change asked" : "Waiting for review";

export const day = (at: string) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function ProposalList({ items }: { items: ProposalItem[] }) {
  return (
    <ul className="proposal-list">
      {items.map((p) => (
        <li key={p.id}>
          <Link to={`/proposals/${p.id}`}>
            <strong>{p.title}</strong>
            {p.isNew && " (new page)"}
          </Link>
          <span className={`proposal-state proposal-${p.state}`}>{stateLabel(p)}</span>
          <span className="admin-hint">
            {p.by && `${p.by} · `}
            {day(p.at)}
            {p.outdated && " · the page changed since"}
            {p.summary && ` · ${p.summary}`}
          </span>
        </li>
      ))}
    </ul>
  );
}
