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

// ── Login rate limit ──
// Failed logins are counted per client and in total; past either limit, logins are refused
// without checking the password until the window ends. Kept in memory: the site runs as one
// replica, and a restart only resets the count.

const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_CLIENT = 5;
const MAX_TOTAL = 30; // spreading guesses over many addresses doesn't help either

const failures = new Map<string, number[]>(); // client → failure times
let allFailures: number[] = [];

const recent = (times: number[], now: number) => times.filter((t) => now - t < WINDOW_MS);

/**
 * The address Railway's edge saw: it sets X-Real-IP itself. Failing that, the last
 * X-Forwarded-For entry, the one the nearest proxy added (earlier entries are client-supplied).
 */
export function clientAddress(request: Request): string {
  const real = request.headers.get("X-Real-IP")?.trim();
  const forwarded = request.headers.get("X-Forwarded-For")?.split(",").at(-1)?.trim();
  return real || forwarded || "unknown";
}

/** Minutes until this client may try again, or 0 if it may try now. */
export function loginLockout(client: string, now = Date.now()): number {
  allFailures = recent(allFailures, now);
  const mine = recent(failures.get(client) ?? [], now);
  if (mine.length) failures.set(client, mine);
  else failures.delete(client);

  const blockedBy = [mine.length >= MAX_PER_CLIENT && mine[0], allFailures.length >= MAX_TOTAL && allFailures[0]].filter(
    (t): t is number => typeof t === "number",
  );
  if (!blockedBy.length) return 0;
  return Math.max(1, Math.ceil((Math.max(...blockedBy) + WINDOW_MS - now) / 60_000));
}

export function recordLoginFailure(client: string, now = Date.now()) {
  failures.set(client, [...(failures.get(client) ?? []), now]);
  allFailures.push(now);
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
