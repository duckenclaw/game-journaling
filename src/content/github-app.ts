import { signJwt } from "../jwt.js";

// The wiki's GitHub App commits under its own name, only to the pages repo. It proves who it is with
// its private key and gets a token that works for an hour.

const API = "https://api.github.com";
const EARLY_MS = 5 * 60 * 1000; // renew before it runs out in the middle of a save

export interface AppCredentials {
  appId: string;
  privateKey: string;
}

/** The key as a variable: the .pem file's text, with real or written-out (\n) line breaks, or in base64. */
export function readPrivateKey(value: string): string {
  const text = value.trim();
  return (text.startsWith("-----") ? text : Buffer.from(text, "base64").toString("utf-8")).replace(/\\n/g, "\n");
}

function appJwt({ appId, privateKey }: AppCredentials, now: number): string {
  const seconds = Math.floor(now / 1000);
  // GitHub's advice: a minute in the past, in case the clocks differ. At most ten minutes long.
  return signJwt({ iat: seconds - 60, exp: seconds + 540, iss: appId }, privateKey);
}

/** Gives out the App's token for one repo, and gets a new one when it is about to run out. */
export function appTokens(app: AppCredentials, repo: string): () => Promise<string> {
  let current: { token: string; until: number } | null = null;
  let pending: Promise<string> | null = null;

  async function renew(): Promise<string> {
    const ask = async (method: string, route: string, body?: unknown) => {
      const res = await fetch(API + route, {
        method,
        headers: {
          Authorization: `Bearer ${appJwt(app, Date.now())}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "game-journaling-wiki",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!res.ok) throw new Error(`GitHub App, ${method} ${route}: ${res.status}${res.status === 404 ? " (is it installed on the pages repo?)" : ""}`);
      return res.json();
    };
    const { id } = (await ask("GET", `/repos/${repo}/installation`)) as { id: number };
    // Only this repo, even if the App is ever installed on more.
    const { token, expires_at } = (await ask("POST", `/app/installations/${id}/access_tokens`, {
      repositories: [repo.split("/")[1]],
    })) as { token: string; expires_at: string };
    current = { token, until: Date.parse(expires_at) - EARLY_MS };
    return token;
  }

  return async () => {
    if (current && Date.now() < current.until) return current.token;
    pending ??= renew().finally(() => (pending = null));
    return pending;
  };
}
