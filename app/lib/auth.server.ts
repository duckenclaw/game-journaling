import crypto from "node:crypto";
import { createCookieSessionStorage, data, redirect } from "react-router";

// One admin (the wiki owner), password from ADMIN_PASSWORD. Without it the admin area 404s.

const password = process.env.ADMIN_PASSWORD;
const secret = process.env.SESSION_SECRET;

export const adminEnabled = () => !!password && !!secret;

const storage = createCookieSessionStorage<{ admin: boolean }>({
  cookie: {
    name: "__wiki_admin",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
    secrets: secret ? [secret] : [],
  },
});

function notFound(): never {
  throw data(null, { status: 404 });
}

/** Compare hashes so the comparison takes the same time whatever the input length. */
export function checkPassword(attempt: string): boolean {
  if (!password) return false;
  const hash = (s: string) => crypto.createHash("sha256").update(s).digest();
  return crypto.timingSafeEqual(hash(attempt), hash(password));
}

export async function isAdmin(request: Request): Promise<boolean> {
  if (!adminEnabled()) return false;
  const session = await storage.getSession(request.headers.get("Cookie"));
  return session.get("admin") === true;
}

/** Call first in every admin loader and action. */
export async function requireAdmin(request: Request): Promise<void> {
  if (!adminEnabled()) notFound();
  if (!(await isAdmin(request))) {
    const url = new URL(request.url);
    throw redirect(`/admin/login?next=${encodeURIComponent(url.pathname + url.search)}`);
  }
}

export async function logIn(request: Request, next: string) {
  if (!adminEnabled()) notFound();
  const session = await storage.getSession(request.headers.get("Cookie"));
  session.set("admin", true);
  // Only same-site paths, so the login form can't be used as an open redirect.
  const target = next.startsWith("/") && !next.startsWith("//") ? next : "/admin";
  return redirect(target, { headers: { "Set-Cookie": await storage.commitSession(session) } });
}

export async function logOut(request: Request) {
  const session = await storage.getSession(request.headers.get("Cookie"));
  return redirect("/", { headers: { "Set-Cookie": await storage.destroySession(session) } });
}
