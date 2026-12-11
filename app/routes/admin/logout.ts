import { redirect } from "react-router";
import type { Route } from "./+types/logout";
import { logOut } from "../../lib/auth.server";

export const action = ({ request }: Route.ActionArgs) => logOut(request);
export const loader = () => redirect("/admin");
