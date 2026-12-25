import crypto from "node:crypto";
import { data } from "react-router";
import type { Route } from "./+types/hooks.github";
import { proposalsEnabled } from "../lib/auth.server";
import { freshen } from "../lib/content.server";
import { githubConfig } from "../../src/content/github.js";
import { db } from "../../src/db/index.js";
import { refreshProposals } from "../../src/proposals/proposals.js";

// GitHub webhook. A push: new content reaches the site without a redeploy. A pull request: proposals
// that were merged, closed or changed on GitHub are up to date here too.
// Configure it on the repo with content type application/json and GITHUB_WEBHOOK_SECRET.

function validSignature(body: string, header: string | null, secret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(`sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`);
  const given = Buffer.from(header);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

interface PushEvent {
  ref?: string;
  after?: string;
  commits?: { added?: string[]; modified?: string[]; removed?: string[] }[];
}

export async function action({ request }: Route.ActionArgs) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) throw data("Webhook not configured", { status: 404 });

  const body = await request.text();
  if (!validSignature(body, request.headers.get("X-Hub-Signature-256"), secret)) {
    return data("Bad signature", { status: 401 });
  }

  const event = request.headers.get("X-GitHub-Event");
  if (event === "ping") return data("pong", { status: 200 });
  if (event === "pull_request" && proposalsEnabled()) {
    refreshProposals(db, githubConfig()!).catch((err) => console.error(`[webhook] proposals: ${err}`));
    return data("Refreshing", { status: 202 });
  }
  if (event !== "push") return data("Ignored", { status: 202 });

  const push = JSON.parse(body) as PushEvent;
  const branch = process.env.GITHUB_BRANCH || "main";
  const touchesContent = (push.commits ?? []).some((c) =>
    [...(c.added ?? []), ...(c.modified ?? []), ...(c.removed ?? [])].some((p) => p.startsWith("lib/")),
  );
  if (push.ref !== `refs/heads/${branch}` || !touchesContent) return data("Ignored", { status: 202 });

  // GitHub gives up after 10 s; pull and sync in the background.
  freshen(push.after).catch((err) => console.error(`[webhook] refresh failed: ${err}`));
  return data("Refreshing", { status: 202 });
}

export function loader() {
  throw data(null, { status: 405 });
}
