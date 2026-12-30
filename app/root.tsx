import { useEffect, useRef, type ReactNode } from "react";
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
  type ShouldRevalidateFunctionArgs,
} from "react-router";
import type { Route } from "./+types/root";
import { SignOut } from "./components/SignOut";
import { CATEGORY_LABELS, MECHANIC_CATEGORIES, STATUS_LABELS, STATUSES } from "./lib/format";
import { useNonce } from "./lib/nonce";
import { getViewer, proposalsEnabled, signInEnabled } from "./lib/auth.server";
import { contributeUrl } from "./lib/repo.server";
import { db } from "../src/db/index.js";
import { countOpen } from "../src/proposals/proposals.js";
import "./styles/app.css";
import "./styles/mobile.css";

const OWNER = "sen";

export async function loader({ request }: Route.LoaderArgs) {
  const { account, admin, owner, edit } = await getViewer(request);
  return {
    contributeUrl: contributeUrl(),
    admin,
    owner,
    contributes: !admin && edit != null && proposalsEnabled(),
    waiting: admin && proposalsEnabled() ? await countOpen(db) : 0,
    signedInAs: account ? { login: account.login, blocked: account.role === "blocked" } : null,
    signIn: signInEnabled(),
  };
}

/** Editing changes nothing here, and refetching after each preview would break the editor when offline. */
export const shouldRevalidate = ({ formAction, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) =>
  formAction?.startsWith("/edit/") ? false : defaultShouldRevalidate;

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

const MENU_ID = "site-menu";

type RootData = Awaited<ReturnType<typeof loader>>;

function AccountMenu({ signedInAs, admin, signIn }: Pick<RootData, "signedInAs" | "admin" | "signIn">) {
  const { pathname, search } = useLocation();
  if (!signedInAs && !admin && !signIn) return null;
  const next = pathname === "/sign-in" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
  return (
    <div className="portlet portlet-account">
      <h2>Account</h2>
      <ul>
        {signedInAs && (
          <li className="account-name">
            <a href={`https://github.com/${signedInAs.login}`}>{signedInAs.login}</a>
            {signedInAs.blocked && " (can only read)"}
          </li>
        )}
        <li>
          {signedInAs || admin ? (
            <SignOut buttonClass="link-button" />
          ) : (
            <Link to={`/sign-in${next}`} rel="nofollow">
              Sign in
            </Link>
          )}
        </li>
      </ul>
    </div>
  );
}

/** A column beside the page; on phones the same links are a sheet opened from the tab bar. */
function Sidebar({ root }: { root?: RootData }) {
  const ref = useRef<HTMLElement>(null);
  const { key } = useLocation();
  useEffect(() => {
    if (ref.current?.matches(":popover-open")) ref.current.hidePopover();
  }, [key]);
  return (
    <nav ref={ref} id={MENU_ID} popover="auto" className="sidebar" aria-label="Site">
      {root?.admin && (
        <div className="portlet portlet-write">
          <h2>Write</h2>
          <ul>
            <li>
              <Link to="/admin/games/new">Add game</Link>
            </li>
            <li>
              <Link to="/admin/mechanics/new">New mechanic</Link>
            </li>
            <li>
              <Link to="/admin/entities/new">New enemy</Link>
            </li>
            <li>
              <Link to="/admin/review">Review{root.waiting > 0 && ` (${root.waiting})`}</Link>
            </li>
            <li>
              <Link to="/admin">Admin</Link>
            </li>
          </ul>
        </div>
      )}
      {root?.contributes && (
        <div className="portlet portlet-write">
          <h2>Write</h2>
          <ul>
            <li>
              <Link to="/proposals">Contribute</Link>
            </li>
          </ul>
        </div>
      )}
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
            <NavLink to="/graph">Graph</NavLink>
          </li>
          <li>
            <Link to="/random">Random page</Link>
          </li>
        </ul>
      </div>
      <div className="portlet portlet-browse">
        <h2>Mechanics</h2>
        <ul>
          {MECHANIC_CATEGORIES.map((c) => (
            <li key={c}>
              <Link to={`/mechanics?category=${c}`}>{CATEGORY_LABELS[c]}</Link>
            </li>
          ))}
        </ul>
      </div>
      <div className="portlet portlet-browse">
        <h2>Library</h2>
        <ul>
          {STATUSES.map((s) => (
            <li key={s}>
              <Link to={`/u/${OWNER}?status=${encodeURIComponent(s)}`}>{STATUS_LABELS[s]}</Link>
            </li>
          ))}
        </ul>
      </div>
      {root && <AccountMenu {...root} />}
    </nav>
  );
}

const icon = (path: ReactNode) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {path}
  </svg>
);

/** Phones only: the main places, within reach of a thumb. */
function TabBar() {
  const { pathname } = useLocation();
  const tabs = [
    { label: "Home", to: "/", active: pathname === "/", icon: icon(<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z" />) },
    {
      label: "Games",
      to: `/u/${OWNER}`,
      active: /^\/(u|games)\//.test(pathname),
      icon: icon(<path d="M7 7h10a5 5 0 0 1 5 5v3a3 3 0 0 1-5.4 1.8L15 15H9l-1.6 1.8A3 3 0 0 1 2 15v-3a5 5 0 0 1 5-5zM7 10v3M5.5 11.5h3M16 11.5h.01M18.5 11.5h.01" />),
    },
    {
      label: "Mechanics",
      to: "/mechanics",
      active: pathname.startsWith("/mechanics"),
      icon: icon(<path d="M4 5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0-2 2zM4 20a2 2 0 0 0 2 1h14v-3M8 7h8M8 11h6" />),
    },
    { label: "Search", to: "/search", active: pathname === "/search", icon: icon(<path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5" />) },
  ];
  return (
    <nav className="tabbar" aria-label="Main">
      {tabs.map((t) => (
        <Link key={t.label} to={t.to} aria-current={t.active ? "page" : undefined}>
          {t.icon}
          {t.label}
        </Link>
      ))}
      <button type="button" popoverTarget={MENU_ID}>
        {icon(<path d="M4 7h16M4 12h16M4 17h16" />)}
        Menu
      </button>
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
  const root = useRouteLoaderData<typeof loader>("root"); // missing on error pages
  const contribute = root?.contributeUrl;
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" />
        <meta name="theme-color" content="#009b4c" />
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
          <Sidebar root={root} />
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
        <TabBar />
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
  const status = isRouteErrorResponse(error) ? error.status : 500;
  const [title, text] =
    status === 404
      ? ["Page not found", "There is currently no text on this page. You can search for its title or go back to the main page."]
      : status === 403
        ? ["Not open to you", "Your account can't use this part of the wiki. You can suggest changes on GitHub, with the link at the bottom of the page."]
        : ["Something broke", "The page failed to load. Try again in a moment."];
  return (
    <article className="article">
      <title>{`${title} · duckenclaw wiki`}</title>
      <header className="article-head">
        <h1 className="first-heading">{title}</h1>
        <p className="tagline">From duckenclaw wiki</p>
      </header>
      <p>{text}</p>
      {import.meta.env.DEV && error instanceof Error && <pre className="stack">{error.stack}</pre>}
      <p>
        <Link to="/">Main page</Link> · <Link to="/random">Random page</Link>
      </p>
    </article>
  );
}
