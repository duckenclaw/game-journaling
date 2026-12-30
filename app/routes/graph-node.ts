import type { Route } from "./+types/graph-node";
import { getNodeDetails } from "../lib/graph.server";

/** Details of one node, for the graph's side panel. */
export async function loader({ request }: Route.LoaderArgs) {
  return getNodeDetails(new URL(request.url).searchParams.get("id") ?? "");
}
