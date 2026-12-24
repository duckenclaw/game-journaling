import type { Route } from "./+types/auth-callback";
import { auth } from "../lib/auth.server";

/** Where GitHub sends people back to. The only address of the sign-in library that is reachable. */
export const loader = ({ request }: Route.LoaderArgs) => auth().handler(request);
