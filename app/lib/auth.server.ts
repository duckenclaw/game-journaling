import crypto from "node:crypto";
import { createCookieSessionStorage, data, redirect } from "react-router";
import { createAuth, type Auth, type Role } from "../../src/accounts/auth.js";
import { appConfigured, type CommitAuthor } from "../../src/content/github.js";
import { db } from "../../src/db/index.js";
import { getUser, OWNER } from "./db.server";
import { safePath } from "./safe-path";

// Two ways in: a GitHub account (the role decides what it may do), and the owner's ADMIN_PASSWORD,
// which stays until GitHub sign-in has proven itself. With neither set up, the admin area 404s.

const password = process.env.ADMIN_PASSWORD;
const secret = process.env.SESSION_SECRET;
const { GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: clientSecret } = process.env;

export const passwordEnabled = () => !!password && !!secret;
export const signInEnabled = () => !!clientId && !!clientSecret && !!secret;
/** Whether people who can't publish may send edits for review. */
export const proposalsEnabled = () => signInEnabled() && appConfigured();
export const adminEnabled = () => passwordEnabled() || signInEnabled();

export const siteUrl = () => process.env.SITE_URL || (process.env.NODE_ENV === "production" ? "https://wiki.duckenclaw.eu" : "http://localhost:5173");

// ── GitHub accounts ──

let instance: Auth | null = null;

/** Sign-in with GitHub; 404s when it isn't set up. */
export function auth(): Auth {
  if (!clientId || !clientSecret || !secret) notFound();
  return (instance ??= createAuth(db, {
    baseURL: siteUrl(),
    secret,
    clientId,
    clientSecret,
    ownerHandle: OWNER,
    ownerGithubId: process.env.WIKI_OWNER_GITHUB_ID?.trim(),
  }));
}

export interface Account {
  id: number;
  handle: string;
  login: string;
  role: Role;
  /** For commits: their name and GitHub no-reply address. */
  author: CommitAuthor;
}

/** Who is signed in with GitHub. Read from the database each time, so a changed role counts at once. */
export async function currentAccount(request: Request): Promise<Account | null> {
  if (!signInEnabled() || !request.headers.get("Cookie")?.includes("wiki.session_token")) return null;
  const session = await auth().api.getSession({ headers: request.headers });
  if (!session) return null;
  const { id, handle, githubLogin, role, name, email } = session.user;
  return { id: Number(id), handle, login: githubLogin ?? handle, role: role as Role, author: { name: name || handle, email } };
}

// ── The owner's password ──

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

async function hasPasswordSession(request: Request): Promise<boolean> {
  if (!passwordEnabled()) return false;
  const session = await storage.getSession(request.headers.get("Cookie"));
  return session.get("admin") === true;
}

// ── What the visitor may do ──

export interface Viewer {
  account: Account | null;
  /** May use the admin area. */
  admin: boolean;
  /** The person the list belongs to. */
  owner: boolean;
  /** What saving a page does for them; null if they can only read. */
  edit: "publish" | "propose" | null;
}

export async function getViewer(request: Request): Promise<Viewer> {
  const [account, byPassword] = await Promise.all([currentAccount(request), hasPasswordSession(request)]);
  const role = account?.role;
  const admin = byPassword || role === "maintainer";
  return {
    account,
    admin,
    owner: byPassword || (admin && account?.handle === OWNER),
    edit: admin || role === "trusted" ? "publish" : role === "new" && proposalsEnabled() ? "propose" : null,
  };
}

/** Whether to offer editing. Visitors are asked to sign in when they take the offer. */
export const offerEdit = (v: Viewer) => v.edit != null || (!v.account && proposalsEnabled());

export const isAdmin = async (request: Request): Promise<boolean> => (await getViewer(request)).admin;

export function signInUrl(request: Request): string {
  const url = new URL(request.url);
  return `${signInEnabled() ? "/sign-in" : "/admin/login"}?next=${encodeURIComponent(url.pathname + url.search)}`;
}

async function requireThat(request: Request, allowed: (v: Viewer) => boolean): Promise<Viewer> {
  if (!adminEnabled()) notFound();
  const viewer = await getViewer(request);
  if (allowed(viewer)) return viewer;
  if (viewer.account || viewer.admin) throw data(null, { status: 403 }); // signing in again wouldn't help
  throw redirect(signInUrl(request));
}

/** Call one of these first in every loader and action that isn't for everyone. */
export const requireAdmin = (request: Request) => requireThat(request, (v) => v.admin);
export const requireOwner = (request: Request) => requireThat(request, (v) => v.owner);
export const requireEditor = (request: Request) => requireThat(request, (v) => v.edit != null);

/** Who to credit for a save. With the password, that's the owner, once they have signed in with GitHub too. */
export async function commitAuthor(viewer: Viewer): Promise<CommitAuthor | undefined> {
  if (viewer.account) return viewer.account.author;
  const owner = await getUser(OWNER);
  return owner?.email ? { name: owner.displayName || owner.githubLogin || owner.handle, email: owner.email } : undefined;
}

export const actingUserId = async (viewer: Viewer): Promise<number | null> => viewer.account?.id ?? (await getUser(OWNER))?.id ?? null;

export async function logIn(request: Request, next: string) {
  if (!passwordEnabled()) notFound();
  const session = await storage.getSession(request.headers.get("Cookie"));
  session.set("admin", true);
  return redirect(safePath(next, "/admin"), { headers: { "Set-Cookie": await storage.commitSession(session) } });
}

/** Ends both kinds of session. */
export async function logOut(request: Request) {
  const headers = new Headers();
  if (signInEnabled()) {
    const signedOut = await auth().api.signOut({ headers: request.headers, returnHeaders: true });
    for (const cookie of signedOut.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
  }
  const session = await storage.getSession(request.headers.get("Cookie"));
  headers.append("Set-Cookie", await storage.destroySession(session));
  return redirect("/", { headers });
}
