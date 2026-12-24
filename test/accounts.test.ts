import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { safePath } from "../app/lib/safe-path.js";
import { createAuth, type Auth, type AuthConfig } from "../src/accounts/auth.js";
import type { Database } from "../src/db/index.js";
import * as schema from "../src/db/schema.js";

// The real sign-in, from the button to the session, with GitHub's two answers stood in for.

const SITE = "http://localhost:5173";
const OWNER_ID = 1001;
const config: AuthConfig = {
  baseURL: SITE,
  secret: "a-long-enough-secret-for-the-tests-only",
  clientId: "client",
  clientSecret: "client-secret",
  ownerHandle: "sen",
  ownerGithubId: String(OWNER_ID),
};

let db: Database;
let auth: Auth;
let github: { id: number; login: string; name?: string | null };
const realFetch = globalThis.fetch;

before(async () => {
  const pg = drizzle({ client: new PGlite(), schema });
  await migrate(pg, { migrationsFolder: "drizzle" });
  db = pg as unknown as Database;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === "https://github.com/login/oauth/access_token") return Response.json({ access_token: "gho_secret", token_type: "bearer", scope: "" });
    if (url === "https://api.github.com/user") return Response.json({ ...github, email: "private@example.com" });
    throw new Error(`Unexpected request to ${url}`);
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});

beforeEach(async () => {
  await db.execute(sql`truncate ${schema.users} restart identity cascade`);
  await db.insert(schema.users).values({ handle: "sen" });
  auth = createAuth(db, config);
});

const cookieHeader = (headers: Headers) =>
  headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

async function start() {
  const { headers, response } = await auth.api.signInSocial({
    body: { provider: "github", callbackURL: "/games/Neva", errorCallbackURL: "/sign-in", disableRedirect: true },
    headers: new Headers(),
    returnHeaders: true,
  });
  return { url: new URL(response.url!), cookie: cookieHeader(headers) };
}
const comeBack = (state: string, cookie: string) =>
  auth.handler(new Request(`${SITE}/auth/callback/github?code=abc&state=${state}`, { headers: { cookie, "user-agent": "Browser", "x-real-ip": "203.0.113.9" } }));

async function signIn(as: typeof github) {
  github = as;
  const { url, cookie } = await start();
  const res = await comeBack(url.searchParams.get("state")!, cookie);
  assert.equal(res.headers.get("location"), "/games/Neva");
  const session = cookieHeader(res.headers);
  return { session, user: (await whoIs(session))! };
}
const whoIs = async (cookie: string) => (await auth.api.getSession({ headers: new Headers({ cookie }) }))?.user ?? null;
const users = () => db.select().from(schema.users).orderBy(schema.users.id);

test("asks GitHub for nothing but who this is", async () => {
  const { url } = await start();
  assert.equal(url.origin + url.pathname, "https://github.com/login/oauth/authorize");
  assert.equal(url.searchParams.get("redirect_uri"), `${SITE}/auth/callback/github`);
  assert.equal(url.searchParams.get("scope") ?? "", "");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
});

test("a new person gets their own user, as a newcomer", async () => {
  const { user } = await signIn({ id: 7, login: "Some-Body", name: "Some Body" });
  assert.equal(user.handle, "some-body");
  assert.equal(user.role, "new");
  const [, row] = await users();
  assert.equal(row.displayName, "Some Body");
  assert.equal(row.githubLogin, "Some-Body");
  assert.equal(row.email, "7+some-body@users.noreply.github.com");
});

test("no token, address or browser is kept", async () => {
  await signIn({ id: 7, login: "somebody" });
  await signIn({ id: 7, login: "somebody" });
  const stored = JSON.stringify([await users(), await db.select().from(schema.accounts), await db.select().from(schema.sessions)]);
  for (const secret of ["gho_secret", "private@example.com", "203.0.113", "Browser"]) assert.ok(!stored.includes(secret), secret);
});

test("the owner's account signs in as the existing owner, as maintainer", async () => {
  const { user } = await signIn({ id: OWNER_ID, login: "duckenclaw", name: "Someone" });
  assert.equal(user.handle, "sen");
  assert.equal(user.role, "maintainer");
  const all = await users();
  assert.equal(all.length, 1);
  assert.equal(all[0].displayName, null); // not renamed by GitHub
});

test("the owner is moved over when they signed in before being configured", async () => {
  auth = createAuth(db, { ...config, ownerGithubId: undefined });
  assert.equal((await signIn({ id: OWNER_ID, login: "duckenclaw" })).user.role, "new");
  auth = createAuth(db, config);
  assert.equal((await signIn({ id: OWNER_ID, login: "duckenclaw" })).user.handle, "sen");
  assert.equal((await db.select().from(schema.accounts)).length, 1);
});

test("nobody becomes the owner by taking their name", async () => {
  const { user } = await signIn({ id: 8, login: "Sen" });
  assert.equal(user.handle, "sen-2");
  assert.equal(user.role, "new");
  await signIn({ id: OWNER_ID, login: "duckenclaw" });
  // The owner renamed on GitHub, and somebody else took the old login.
  await signIn({ id: OWNER_ID, login: "duck" });
  assert.equal((await signIn({ id: 9, login: "duckenclaw" })).user.role, "new");
  assert.equal((await users())[0].githubLogin, "duck");
});

test("coming back keeps the user and role, and follows a changed login", async () => {
  const first = await signIn({ id: 7, login: "before" });
  await db.update(schema.users).set({ role: "trusted" }).where(eq(schema.users.id, Number(first.user.id)));
  const again = await signIn({ id: 7, login: "after" });
  assert.equal(again.user.id, first.user.id);
  assert.equal(again.user.handle, "before");
  assert.equal(again.user.githubLogin, "after");
  assert.equal(again.user.role, "trusted");
});

test("a changed role counts for sessions that already exist", async () => {
  const { session, user } = await signIn({ id: 7, login: "somebody" });
  await db.update(schema.users).set({ role: "blocked" }).where(eq(schema.users.id, Number(user.id)));
  assert.equal((await whoIs(session))!.role, "blocked");
});

test("a sign-in started in another browser is refused", async () => {
  github = { id: 7, login: "somebody" };
  const mine = await start();
  const theirs = await start();
  for (const cookie of ["", theirs.cookie]) {
    const res = await comeBack(mine.url.searchParams.get("state")!, cookie);
    assert.match(res.headers.get("location")!, /\/sign-in\?error=/);
    assert.equal(await whoIs(cookieHeader(res.headers)), null);
  }
  assert.equal((await users()).length, 1);
});

test("signing out ends the session on the server too", async () => {
  const { session } = await signIn({ id: 7, login: "somebody" });
  await auth.api.signOut({ headers: new Headers({ cookie: session }) });
  assert.equal(await whoIs(session), null);
  assert.equal((await db.select().from(schema.sessions)).length, 0);
});

test("the next page is always on this site", () => {
  assert.equal(safePath("/edit/games/Neva?x=1#a"), "/edit/games/Neva?x=1#a");
  for (const bad of ["https://evil.com", "//evil.com", "/\\evil.com", "/\t/evil.com", "/..//evil.com", "javascript:alert(1)", "", null]) {
    assert.equal(safePath(bad, "/admin"), "/admin", String(bad));
  }
});
