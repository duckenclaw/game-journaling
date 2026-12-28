import type { ReactNode } from "react";
import { NavLink, useNavigation, useRouteLoaderData } from "react-router";
import { SignOut } from "../components/SignOut";
import type { loader as rootLoader } from "../root";
import adminCss from "../styles/admin.css?url";

// Shared by the admin route modules. Admin pages are private: never indexed.

export const adminLinks = () => [{ rel: "stylesheet", href: adminCss }];

export const adminMeta = (title: string) => [
  { title: `${title} · Admin · duckenclaw wiki` },
  { name: "robots", content: "noindex, nofollow" },
];

export function AdminShell({ title, children }: { title: string; children: ReactNode }) {
  const root = useRouteLoaderData<typeof rootLoader>("root");
  const waiting = root?.waiting ?? 0;
  return (
    <div className="admin">
      <nav className="admin-nav" aria-label="Admin">
        <NavLink to="/admin" end>
          Overview
        </NavLink>
        <NavLink to="/admin/review">
          Review
          {waiting > 0 && (
            <span className="admin-count">
              {waiting}
              <span className="visually-hidden"> waiting</span>
            </span>
          )}
        </NavLink>
        {root?.owner && (
          <>
            <NavLink to="/admin/calendar">Release calendar</NavLink>
            <NavLink to="/admin/steam">Steam</NavLink>
          </>
        )}
        <NavLink to="/admin/people">People</NavLink>
        <span className="admin-nav-new" role="group" aria-label="New page">
          <span aria-hidden="true">New:</span>
          <NavLink to="/admin/games/new">Game</NavLink>
          <NavLink to="/admin/mechanics/new">Mechanic</NavLink>
          <NavLink to="/admin/entities/new">Enemy</NavLink>
        </span>
        <SignOut className="admin-logout" />
      </nav>
      <h1 className="admin-title">{title}</h1>
      {children}
    </div>
  );
}

/** A boxed part of a page, under its own heading. */
export function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel">
      <header>
        <h2>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

/** Submit button that shows progress: generating and committing takes a few seconds. */
export function SubmitButton({ children, busy = "Working…", name, value, className = "" }: { children: ReactNode; busy?: string; name?: string; value?: string; className?: string }) {
  const nav = useNavigation();
  const pending = nav.state === "submitting" && (!name || nav.formData?.get(name) === value);
  return (
    <button type="submit" className={`admin-button ${className}`.trim()} name={name} value={value} disabled={nav.state === "submitting"}>
      {pending ? busy : children}
    </button>
  );
}

export function ErrorNote({ error }: { error?: string | null }) {
  return error ? (
    <p className="admin-error" role="alert">
      {error}
    </p>
  ) : null;
}

/** "a, b , c" → ["a", "b", "c"] */
export function splitList(value: FormDataEntryValue | null): string[] {
  return String(value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function field(form: FormData, name: string): string {
  return String(form.get(name) ?? "").trim();
}
