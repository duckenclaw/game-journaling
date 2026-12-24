import { redirect } from "react-router";
import type { Route } from "./+types/sign-out";
import { logOut } from "../lib/auth.server";

export const action = ({ request }: Route.ActionArgs) => logOut(request);
export const loader = () => redirect("/");
