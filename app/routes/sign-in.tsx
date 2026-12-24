import { data, Form, Link, redirect } from "react-router";
import type { Route } from "./+types/sign-in";
import { ErrorNote, SubmitButton } from "../admin/ui";
import { auth, getViewer, passwordEnabled, proposalsEnabled, signInEnabled } from "../lib/auth.server";
import { contributeUrl } from "../lib/repo.server";
import { safePath } from "../lib/safe-path";
import adminCss from "../styles/admin.css?url";

export const links = () => [{ rel: "stylesheet", href: adminCss }];
export const meta = () => [{ title: "Sign in · duckenclaw wiki" }, { name: "robots", content: "noindex" }];

export async function loader({ request }: Route.LoaderArgs) {
  if (!signInEnabled()) throw data(null, { status: 404 });
  const params = new URL(request.url).searchParams;
  const next = safePath(params.get("next"));
  const { account, admin } = await getViewer(request);
  if (account || admin) throw redirect(next);
  const error = params.get("error");
  return {
    next,
    // GitHub's own wording stays out of the page: anyone can put text in a link.
    error: !error ? null : error === "access_denied" ? "You cancelled on GitHub, so you're not signed in." : "Signing in didn't work. Please try again.",
    contributeUrl: contributeUrl(),
    password: passwordEnabled(),
    open: proposalsEnabled(),
  };
}

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const next = safePath(form.get("next")?.toString());
  const { headers, response } = await auth().api.signInSocial({
    body: { provider: "github", callbackURL: next, errorCallbackURL: `/sign-in?next=${encodeURIComponent(next)}`, disableRedirect: true },
    headers: request.headers,
    returnHeaders: true,
  });
  if (!response.url) throw new Error("No GitHub address to sign in at");
  const cookies = headers.getSetCookie().map((c): [string, string] => ["Set-Cookie", c]);
  return redirect(response.url, { headers: cookies });
}

export default function SignIn({ loaderData }: Route.ComponentProps) {
  const { next, error, contributeUrl, password, open } = loaderData;
  return (
    <div className="admin">
      <h1 className="admin-title">Sign in</h1>
      <p>
        Use your GitHub account. The wiki sees only your public profile: it stores your name, login and account number, and gets no
        access to your repositories or email address.
      </p>
      <Form method="post" className="admin-form">
        <input type="hidden" name="next" value={next} />
        <ErrorNote error={error} />
        <SubmitButton busy="Going to GitHub…">Sign in with GitHub</SubmitButton>
      </Form>
      <p className="admin-hint">
        {open ? "Then you can edit any page. A maintainer reads your edits before they go live." : "Editing here is only open to maintainers for now."}
        {contributeUrl && (
          <>
            {" "}
            You can also <a href={contributeUrl}>suggest changes on GitHub</a>.
          </>
        )}
      </p>
      {password && (
        <p className="admin-hint">
          <Link to={`/admin/login?next=${encodeURIComponent(next === "/" ? "/admin" : next)}`}>Use the admin password</Link>
        </p>
      )}
    </div>
  );
}
