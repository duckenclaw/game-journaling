import { data, Form, redirect, useActionData, useSearchParams } from "react-router";
import type { Route } from "./+types/login";
import { checkPassword, clientAddress, isAdmin, logIn, loginLockout, passwordEnabled, recordLoginFailure } from "../../lib/auth.server";
import { adminLinks, adminMeta, ErrorNote, SubmitButton } from "../../admin/ui";

export const links = adminLinks;
export const meta = () => adminMeta("Log in");

export async function loader({ request }: Route.LoaderArgs) {
  if (!passwordEnabled()) throw data(null, { status: 404 });
  if (await isAdmin(request)) throw redirect("/admin");
  return null;
}

export async function action({ request }: Route.ActionArgs) {
  if (!passwordEnabled()) throw data(null, { status: 404 });
  const client = clientAddress(request);
  const wait = loginLockout(client);
  if (wait) return data({ error: `Too many failed attempts. Try again in ${wait} min.` }, { status: 429 });

  const form = await request.formData();
  if (!checkPassword(String(form.get("password") ?? ""))) {
    recordLoginFailure(client);
    // A little friction for guessing.
    await new Promise((r) => setTimeout(r, 800));
    return { error: "Wrong password." };
  }
  return logIn(request, String(form.get("next") ?? "/admin"));
}

export default function Login() {
  const result = useActionData<typeof action>();
  const [params] = useSearchParams();
  return (
    <div className="admin">
      <h1 className="admin-title">Admin</h1>
      <Form method="post" className="admin-form">
        <input type="hidden" name="next" value={params.get("next") ?? "/admin"} />
        <label className="admin-field">
          Password
          <input type="password" name="password" autoComplete="current-password" required autoFocus />
        </label>
        <ErrorNote error={result?.error} />
        <SubmitButton busy="Checking…">Log in</SubmitButton>
      </Form>
    </div>
  );
}
