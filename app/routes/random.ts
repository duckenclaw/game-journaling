import { redirect } from "react-router";
import { randomPage } from "../lib/db.server";

export async function loader() {
  return redirect(await randomPage(), { headers: { "Cache-Control": "no-store" } });
}
