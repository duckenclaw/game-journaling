import { and, eq, inArray, ne } from "drizzle-orm";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { z } from "zod";
import type { Database } from "../db/index.js";
import * as schema from "../db/schema.js";

// Sign-in with GitHub, through Better Auth. It only answers "who is this?": no scopes are asked
// for, GitHub's tokens are thrown away once the profile is read, and no email address,
// IP address or browser is stored.

export type Role = (typeof schema.userRole.enumValues)[number];

export interface AuthConfig {
  baseURL: string; // where the site is served, without a path
  secret: string;
  clientId: string;
  clientSecret: string;
  /** The user who owns the wiki, and the GitHub account number that signs in as them. */
  ownerHandle: string;
  ownerGithubId?: string;
}

/** GitHub sends people back to <baseURL>/auth/callback/github. */
export const AUTH_PATH = "/auth";

const PROVIDER = "github";

const githubUser = z.object({ id: z.number().int().positive(), login: z.string().min(1), name: z.string().nullish() });
export type GithubUser = z.infer<typeof githubUser>;

async function fetchGithubUser(accessToken: string | undefined): Promise<GithubUser | null> {
  const res = await fetch("https://api.github.com/user", {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/vnd.github+json", "User-Agent": "game-journaling-wiki" },
  });
  if (!res.ok) {
    console.error(`[auth] GitHub /user: ${res.status}`);
    return null;
  }
  return githubUser.parse(await res.json());
}

/** The address GitHub itself gives an account for commits, so nobody's own address is needed. */
export const noReplyAddress = (user: Pick<GithubUser, "id" | "login">) => `${user.id}+${user.login}@users.noreply.github.com`.toLowerCase();

/** The GitHub login in lower case, or with a number when that address is taken (by the owner, say). */
async function freeHandle(db: Database, login: string): Promise<string> {
  const base = login.toLowerCase();
  for (let n = 1; ; n++) {
    const handle = n === 1 ? base : `${base}-${n}`;
    const [taken] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.handle, handle));
    if (!taken) return handle;
  }
}

/**
 * Runs before each sign-in is matched to a user. Ties the owner's GitHub account to the row that
 * already holds their list, and keeps the login of returning people up to date. Matching is by
 * GitHub's account number: a login can be given up and then taken by somebody else.
 */
export async function prepareSignIn(db: Database, github: GithubUser, owner: Pick<AuthConfig, "ownerHandle" | "ownerGithubId">) {
  const { users, accounts } = schema;
  const accountId = String(github.id);
  const identity = { githubLogin: github.login, email: noReplyAddress(github) };

  await db.transaction(async (tx) => {
    if (accountId === owner.ownerGithubId) {
      const [me] = await tx.select({ id: users.id }).from(users).where(eq(users.handle, owner.ownerHandle));
      if (me) {
        // Signed in before WIKI_OWNER_GITHUB_ID was set: the account moves over from the user made then.
        await tx.update(users).set({ email: null }).where(and(eq(users.email, identity.email), ne(users.id, me.id)));
        await tx
          .insert(accounts)
          .values({ userId: me.id, providerId: PROVIDER, accountId })
          .onConflictDoUpdate({ target: [accounts.providerId, accounts.accountId], set: { userId: me.id } });
        await tx.update(users).set({ role: "maintainer" }).where(eq(users.id, me.id));
      }
    }
    const linked = tx
      .select({ id: accounts.userId })
      .from(accounts)
      .where(and(eq(accounts.providerId, PROVIDER), eq(accounts.accountId, accountId)));
    await tx.update(users).set(identity).where(inArray(users.id, linked));
  });
}

export function createAuth(db: Database, config: AuthConfig) {
  return betterAuth({
    baseURL: config.baseURL,
    basePath: AUTH_PATH,
    secret: config.secret,
    telemetry: { enabled: false },
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user: schema.users, session: schema.sessions, account: schema.accounts, verification: schema.verifications },
      transaction: true,
    }),
    socialProviders: {
      github: {
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        disableDefaultScope: true,
        async getUserInfo(tokens) {
          const github = await fetchGithubUser(tokens.accessToken);
          if (!github) return null;
          await prepareSignIn(db, github, config);
          return {
            // Used for a new user only; people who already have one keep what is stored.
            user: {
              name: (github.name?.trim() || github.login).slice(0, 80),
              email: noReplyAddress(github),
              emailVerified: false,
              handle: await freeHandle(db, github.login),
              githubLogin: github.login,
            },
            data: github as never, // the parts of GitHub's profile we read; the library needs only the id
          };
        },
      },
    },
    user: {
      fields: { name: "displayName" },
      additionalFields: {
        handle: { type: "string", required: true },
        githubLogin: { type: "string", required: false },
        role: { type: "string", required: false, input: false, defaultValue: "new" },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      disableSessionRefresh: true, // pages only read the session, so they couldn't pass on a renewed cookie
    },
    account: {
      storeStateStrategy: "cookie", // a started sign-in leaves nothing in the database
      updateAccountOnSignIn: false,
      accountLinking: { disableImplicitLinking: true }, // only the account number decides who someone is
    },
    databaseHooks: {
      account: {
        create: {
          before: async (account) => ({
            data: {
              ...account,
              accessToken: null,
              refreshToken: null,
              idToken: null,
              accessTokenExpiresAt: null,
              refreshTokenExpiresAt: null,
            },
          }),
        },
      },
      session: { create: { before: async (session) => ({ data: { ...session, ipAddress: null, userAgent: null } }) } },
    },
    advanced: {
      database: { generateId: "serial" },
      cookiePrefix: "wiki",
      ipAddress: { ipAddressHeaders: ["x-real-ip"] }, // set by Railway's edge; used to limit attempts
    },
    onAPIError: { errorURL: `${config.baseURL}/sign-in` },
  });
}

export type Auth = ReturnType<typeof createAuth>;
