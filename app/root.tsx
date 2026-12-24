import {
  Form,
  isRouteErrorResponse,
  Link,
  Links,
  Meta,
  NavLink,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLocation,
  useRouteLoaderData,
  useSearchParams,
} from "react-router";
import type { Route } from "./+types/root";
import { CATEGORY_LABELS, MECHANIC_CATEGORIES, STATUS_LABELS, STATUSES } from "./lib/format";
import { useNonce } from "./lib/nonce";
import { contributeUrl } from "./lib/repo.server";
import "./styles/app.css";

const OWNER = "sen";

export function loader() {
  return { contributeUrl: contributeUrl() };
}

export const links: Route.LinksFunction = () => [
  { rel: "preconnect", href: "https://images.igdb.com" },
];

function SearchBox() {
  const [params] = useSearchParams();
  return (
    <Form className="search" method="get" action="/search" role="search">
      <label className="visually-hidden" htmlFor="site-search">
        Search duckenclaw wiki
      </label>
      <input
        id="site-search"
        type="search"
        name="q"
        placeholder="Search duckenclaw wiki"
        defaultValue={params.get("q") ?? ""}
        autoComplete="off"
      />
      <button type="submit">Search</button>
    </Form>
  );
}

function Sidebar() {
  return (
    <nav className="sidebar" aria-label="Site">
      <div className="portlet">
        <h2>Navigation</h2>
        <ul>
          <li>
            <NavLink to="/" end>
              Main page
            </NavLink>
          </li>
          <li>
            <NavLink to={`/u/${OWNER}`}>All games</NavLink>
          </li>
          <li>
            <NavLink to="/mechanics" end>
              All mechanics
            </NavLink>
          </li>
          <li>
            <Link to="/random">Random page</Link>
          </li>
        </ul>
      </div>
      <div className="portlet">
        <h2>Mechanics</h2>
        <ul>
          {MECHANIC_CATEGORIES.map((c) => (
            <li key={c}>
              <Link to={`/mechanics?category=${c}`}>{CATEGORY_LABELS[c]}</Link>
            </li>
          ))}
        </ul>
      </div>
      <div className="portlet">
        <h2>Library</h2>
        <ul>
          {STATUSES.map((s) => (
            <li key={s}>
              <Link to={`/u/${OWNER}?status=${encodeURIComponent(s)}`}>{STATUS_LABELS[s]}</Link>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}

/** Pixel favicons (drawn in scripts/favicons.py): a book for the wiki, the book and a pencil for admin. */
function Favicons() {
  const icon = useLocation().pathname.startsWith("/admin") ? "admin" : "wiki";
  return (
    <>
      <link rel="icon" type="image/svg+xml" href={`/icons/${icon}.svg`} />
      <link rel="icon" type="image/png" sizes="32x32" href={`/icons/${icon}-32.png`} />
      <link rel="apple-touch-icon" href={`/icons/${icon}-180.png`} />
    </>
  );
}

export function Layout({ children }: { children: React.ReactNode }) {
  const nonce = useNonce();
  const contribute = useRouteLoaderData<typeof loader>("root")?.contributeUrl; // missing on error pages
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Favicons />
        <Meta />
        <Links />
      </head>
      <body>
        <a className="skip" href="#content">
          Skip to content
        </a>
        <header className="bar">
          <Link className="brand" to="/">
            <img src="/favicon.png" alt="" width={36} height={36} />
            <span>
              <span className="brand-name">duckenclaw wiki</span>
              <span className="brand-sub">The game mechanics wiki</span>
            </span>
          </Link>
          <SearchBox />
        </header>
        <div className="shell">
          <Sidebar />
          <main id="content" className="content">
            {children}
          </main>
        </div>
        <footer className="footer">
          <span>
            Written as I play. <a href="https://sen.duckenclaw.eu">About me</a>.
            {contribute && (
              <>
                {" "}
                <a href={contribute}>Help write it</a>.
              </>
            )}
          </span>
          <span>
            Game data and cover art from <a href="https://www.igdb.com">IGDB</a>. Board games{" "}
            <a href="https://boardgamegeek.com">Powered by BGG</a>.
          </span>
        </footer>
        <ScrollRestoration nonce={nonce} />
        <Scripts nonce={nonce} />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  return (
    <article className="article">
      <title>{`${notFound ? "Page not found" : "Error"} · duckenclaw wiki`}</title>
      <header className="article-head">
        <h1 className="first-heading">{notFound ? "Page not found" : "Something broke"}</h1>
        <p className="tagline">From duckenclaw wiki</p>
      </header>
      <p>
        {notFound
          ? "There is currently no text on this page. You can search for its title or go back to the main page."
          : "The page failed to load. Try again in a moment."}
      </p>
      {import.meta.env.DEV && error instanceof Error && <pre className="stack">{error.stack}</pre>}
      <p>
        <Link to="/">Main page</Link> · <Link to="/random">Random page</Link>
      </p>
    </article>
  );
}
