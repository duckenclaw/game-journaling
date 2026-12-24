import { Fragment, useId, type ReactNode } from "react";
import { Link } from "react-router";

// The pieces that make a page read as a wiki article: title block, infobox, contents box,
// hatnotes, category bar and "last edited" line.

/** Anchor id for a section heading, also used by the contents box. */
export function anchor(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export interface Crumb {
  label: string;
  to: string;
}

export function ArticleHeader({
  title,
  crumbs = [],
  kicker,
  edit,
}: {
  title: string;
  crumbs?: Crumb[];
  kicker?: ReactNode;
  /** Where to edit this page, for people who may. */
  edit?: { to: string; label: string } | null;
}) {
  return (
    <header className="article-head">
      {crumbs.length > 0 && (
        <nav className="crumbs" aria-label="Breadcrumbs">
          {crumbs.map((c, i) => (
            <Fragment key={c.to}>
              {i > 0 && <span aria-hidden="true"> › </span>}
              <Link to={c.to}>{c.label}</Link>
            </Fragment>
          ))}
        </nav>
      )}
      <div className="heading-row">
        <h1 className="first-heading">{title}</h1>
        {edit && (
          <Link className="edit-button" to={edit.to}>
            {edit.label}
          </Link>
        )}
      </div>
      <p className="tagline">
        <span className="tagline-site">From duckenclaw wiki{kicker && " · "}</span>
        {kicker}
      </p>
    </header>
  );
}

export type InfoboxRow = [label: string, value: ReactNode];

export function Infobox({
  title,
  image,
  caption,
  rows,
  sections = [],
}: {
  title: string;
  image?: ReactNode;
  caption?: ReactNode;
  rows: InfoboxRow[];
  sections?: { title: string; rows: InfoboxRow[] }[];
}) {
  const show = (r: InfoboxRow[]) =>
    r.filter(([, v]) => v != null && v !== false && v !== "" && !(Array.isArray(v) && !v.length));
  const more = sections.filter((s) => show(s.rows).length);
  const id = useId();
  return (
    <aside className={image ? "infobox infobox-pictured" : "infobox"} aria-label={`${title} summary`}>
      <div className="infobox-title">{title}</div>
      {image && <div className="infobox-image">{image}</div>}
      {caption && <div className="infobox-caption">{caption}</div>}
      <table>
        <tbody>
          {show(rows).map(([label, value]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {more.length > 0 && (
        <>
          {/* Phones start with these rows folded; elsewhere the switch is hidden. */}
          <input id={id} type="checkbox" className="fold-switch" />
          <label htmlFor={id} className="fold-label">
            Details
          </label>
          <table className="fold">
            <tbody>
              {more.map((s) => (
                <Fragment key={s.title}>
                  <tr>
                    <th colSpan={2} className="infobox-section">
                      {s.title}
                    </th>
                  </tr>
                  {show(s.rows).map(([label, value]) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      <td>{value}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </>
      )}
    </aside>
  );
}

export interface TocItem {
  label: string;
  children?: string[];
}

/** Numbered contents box; shown once an article has three or more sections, like MediaWiki. */
export function Toc({ items }: { items: TocItem[] }) {
  if (items.length < 3) return null;
  return (
    <nav className="toc" aria-labelledby="toc-title">
      <div id="toc-title" className="toc-title">
        Contents
      </div>
      <ol>
        {items.map((item) => (
          <li key={item.label}>
            <a href={`#${anchor(item.label)}`}>{item.label}</a>
            {item.children && item.children.length > 0 && (
              <ol>
                {item.children.map((c) => (
                  <li key={c}>
                    <a href={`#${anchor(c)}`}>{c}</a>
                  </li>
                ))}
              </ol>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Section heading with an anchor the contents box links to. */
export function H2({ children }: { children: string }) {
  return <h2 id={anchor(children)}>{children}</h2>;
}

export function H3({ children, id }: { children: ReactNode; id: string }) {
  return <h3 id={anchor(id)}>{children}</h3>;
}

export function Hatnote({ children }: { children: ReactNode }) {
  return <div className="hatnote">{children}</div>;
}

export function CategoryBar({ links }: { links: Crumb[] }) {
  if (!links.length) return null;
  return (
    <div className="catlinks">
      <Link to="/mechanics">Categories</Link>:{" "}
      <ul>
        {links.map((c) => (
          <li key={c.to + c.label}>
            <Link to={c.to}>{c.label}</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LastEdited({
  at,
  source,
  editHere,
}: {
  at: string | Date | null | undefined;
  source?: { edit: string; history: string } | null;
  /** The site's own editor, for people who may use it. */
  editHere?: string | null;
}) {
  if (!at) return null;
  const date = new Date(at);
  return (
    <p className="lastmod">
      This page was last edited on{" "}
      <time dateTime={date.toISOString()}>
        {date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}
      </time>
      .
      {editHere && (
        <>
          {" "}
          <Link to={editHere}>Edit this page</Link>
          {source && " ·"}
        </>
      )}
      {source && (
        <>
          {" "}
          <a href={source.edit}>Edit on GitHub</a> · <a href={source.history}>History</a>
        </>
      )}
    </p>
  );
}

/** Raw HTML from the markdown renderer. */
export function Html({ html, className }: { html: string; className?: string }) {
  return <div className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
