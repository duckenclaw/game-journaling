import type { ReactNode } from "react";
import { Form, Link, useNavigation } from "react-router";
import adminCss from "../styles/admin.css?url";

// Shared by the admin route modules. Admin pages are private: never indexed.

export const adminLinks = () => [{ rel: "stylesheet", href: adminCss }];

export const adminMeta = (title: string) => [
  { title: `${title} · Admin · duckenclaw wiki` },
  { name: "robots", content: "noindex, nofollow" },
];

export function AdminShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="admin">
      <nav className="admin-nav" aria-label="Admin">
        <Link to="/admin">Dashboard</Link>
        <Link to="/admin/review">Review</Link>
        <Link to="/admin/people">People</Link>
        <Link to="/admin/games/new">Add game</Link>
        <Link to="/admin/mechanics/new">New mechanic</Link>
        <Link to="/admin/entities/new">New enemy / obstacle</Link>
        <Form method="post" action="/sign-out" className="admin-logout">
          <button type="submit">Log out</button>
        </Form>
      </nav>
      <h1 className="admin-title">{title}</h1>
      {children}
    </div>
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
