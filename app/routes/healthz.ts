import { ping } from "../lib/db.server";

/** Railway healthcheck: the server is up and can reach Postgres. */
export async function loader() {
  await ping();
  return new Response("ok", { headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
}
