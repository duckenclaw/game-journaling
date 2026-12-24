import type { Route } from "./+types/list-export";
import { db } from "../../../src/db/index.js";
import { exportList, listToMarkdown } from "../../../src/library/entries.js";
import { requireOwner } from "../../lib/auth.server";
import { OWNER } from "../../lib/db.server";

/** Download the list: markdown to read, JSON to restore with `npm run list:restore`. */
export async function loader({ request }: Route.LoaderArgs) {
  await requireOwner(request);
  const json = new URL(request.url).searchParams.get("format") === "json";
  const list = await exportList(db, OWNER);
  return new Response(json ? JSON.stringify(list, null, 2) : listToMarkdown(list), {
    headers: {
      "Content-Type": `${json ? "application/json" : "text/markdown"}; charset=utf-8`,
      "Content-Disposition": `attachment; filename="game-list-${list.exportedAt.slice(0, 10)}.${json ? "json" : "md"}"`,
      "Cache-Control": "no-store",
    },
  });
}
