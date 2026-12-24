import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { data, Form, Link, redirect, useBlocker, useFetcher } from "react-router";
import type { Route } from "./+types/edit";
import { ErrorNote, SubmitButton } from "../admin/ui";
import { LinkTextarea } from "../components/LinkTextarea";
import { Html } from "../components/wiki";
import { adminEnabled, isAdmin, requireAdmin } from "../lib/auth.server";
import { commit, freshen, StagedIO } from "../lib/content.server";
import { getLinkIndex } from "../lib/db.server";
import { clearDraft, readDraft, writeDraft } from "../lib/draft";
import { CATEGORY_LABELS, humanize } from "../lib/format";
import { renderMarkdown } from "../lib/markdown.server";
import adminCss from "../styles/admin.css?url";
import { checkStaged } from "../../src/content/check.js";
import { blobSha } from "../../src/content/github.js";
import { EditConflictError } from "../../src/content/io.js";
import { editorFields, InvalidEditError, pageAddress, readPage, writePage, type PageAddress } from "../../src/content/page-file.js";
import { mechanicFileContent } from "../../src/content/templates.js";
import { toSlug } from "../../src/sync/wiki-link.js";

// The site editor, at /edit/ plus the page's own address: /edit/games/Neva, /edit/mechanics/Dash.
// A mechanic that has no page yet can be written here too.

export const links = () => [{ rel: "stylesheet", href: adminCss }];

export const meta = ({ loaderData }: Route.MetaArgs) => [
  { title: `${loaderData ? `Editing ${loaderData.title}` : "Not found"} · duckenclaw wiki` },
  { name: "robots", content: "noindex, nofollow" },
];

const MAX_LENGTH = 200_000; // well over what the check allows, so it gets to explain

const pageTitle = (page: PageAddress) => page.slug.split("/").at(-1)!.replace(/-/g, " ");

/** The file to edit; for a mechanic nobody wrote yet, the template. Null when there's no such page. */
function openPage(page: PageAddress, io: StagedIO): { raw: string; base: string } | null {
  const raw = io.read(page.file);
  if (raw != null) return { raw, base: blobSha(raw) };
  if (page.kind !== "mechanics" || toSlug(page.slug) !== page.slug) return null;
  return { raw: mechanicFileContent({ title: pageTitle(page) }, io), base: "" };
}

export async function loader({ params, request }: Route.LoaderArgs) {
  await requireAdmin(request);
  const page = pageAddress(params["*"]);
  const opened = page && openPage(page, new StagedIO());
  if (!page || !opened) throw data(null, { status: 404 });

  const index = await getLinkIndex();
  const { values, body } = readPage(opened.raw, page.kind);
  return {
    address: params["*"],
    title: values.title || pageTitle(page),
    href: page.href,
    isNew: !opened.base,
    base: opened.base,
    fields: editorFields(page.kind),
    values,
    body,
    previewHtml: renderMarkdown(body, index, page.game),
    suggestions: index.suggestions(page.game),
  };
}

interface EditResult {
  error?: string;
  problems?: string[];
  previewHtml?: string;
  /** Somebody else saved first: their version, and what to send to replace it. */
  conflict?: { base: string; body: string; details: string[] };
}

export async function action({ params, request }: Route.ActionArgs): Promise<EditResult | Response> {
  if (!adminEnabled()) throw data(null, { status: 404 });
  // No redirect to the login page here: it would throw away what was written.
  if (!(await isAdmin(request))) return { error: "You're signed out, or your account can't edit here. Sign in from another tab, then save again; your text is still here." };
  const page = pageAddress(params["*"]);
  if (!page) throw data(null, { status: 404 });

  const form = await request.formData();
  const body = String(form.get("body") ?? "");
  if (body.length > MAX_LENGTH) return { error: "This page is too long." };
  if (form.get("intent") === "preview") return { previewHtml: renderMarkdown(body, await getLinkIndex(), page.game) };

  try {
    await freshen();
    const io = new StagedIO();
    const current = openPage(page, io);
    if (!current) return { error: "This page doesn't exist any more." };
    const fields = editorFields(page.kind);
    const values = Object.fromEntries(fields.map((f) => [f.key, form.get(`field:${f.key}`)?.toString()]));
    if (current.base !== form.get("base")) {
      const theirs = readPage(current.raw, page.kind);
      const lines = (value = "") => value.split(/\r?\n/).map((v) => v.trim()).filter(Boolean).join(", ");
      return {
        error: "Someone changed this page while you were editing. Nothing was saved, and your text is still here.",
        conflict: {
          base: current.base,
          body: theirs.body,
          details: fields
            .filter((f) => values[f.key] !== undefined && lines(theirs.values[f.key]) !== lines(values[f.key]))
            .map((f) => `${f.label}: ${lines(theirs.values[f.key]) || "empty"}`),
        },
      };
    }

    io.write(page.file, writePage(current.raw, page.kind, { values, body }));
    if (!io.changes.size) return redirect(page.href);

    const problems = checkStaged(io.root, io.changes);
    if (problems.length) return { error: "Nothing was saved yet. Please fix this first:", problems };

    const summary = String(form.get("summary") ?? "").replace(/\s+/g, " ").trim().slice(0, 100);
    await commit(io, `${current.base ? "Edit" : "Add"} ${values.title?.trim() || pageTitle(page)}${summary && `: ${summary}`}`);
    return redirect(page.href);
  } catch (err) {
    if (err instanceof InvalidEditError) return { error: err.message };
    if (err instanceof EditConflictError) return { error: "Someone saved this page at the same moment. Nothing of yours was saved; save again to see their version." };
    console.error("[edit]", err);
    return { error: `Couldn't save, and your text is still here: ${err instanceof Error ? err.message : err}` };
  }
}

/** Reloading after a preview would only fetch the same page again. */
export const shouldRevalidate = () => false;

/** Phones lose their connection: say so and keep the text, instead of showing the error page. */
export async function clientAction({ params, serverAction }: Route.ClientActionArgs) {
  try {
    return await serverAction();
  } catch (err) {
    if (err instanceof Response && err.status >= 300 && err.status < 400) clearDraft(params["*"]); // saved
    if (err instanceof TypeError) return { error: "Couldn't reach the site. Your text is still here; try again when you're back online." };
    throw err;
  }
}

/**
 * Sizes the full-screen editor to what the on-screen keyboard leaves free. iPhones lay the keyboard
 * over the page without telling CSS about it.
 */
function useVisibleArea(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const fit = () => {
      if (view.scale > 1.01) return; // pinch zoom, not a keyboard
      ref.current?.style.setProperty("--visible-height", `${view.height}px`);
      ref.current?.style.setProperty("--visible-top", `${view.offsetTop}px`);
    };
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
    };
  }, [ref]);
}

const TABS = { write: "Write", preview: "Preview", details: "Details" };
type Tab = keyof typeof TABS;

// A new key per page, so moving from one editor to another starts fresh. So does discarding a draft.
export default function Edit(props: Route.ComponentProps) {
  const [round, setRound] = useState(0);
  return <Editor key={`${props.loaderData.address}#${round}`} {...props} startOver={() => setRound(round + 1)} />;
}

function Editor({ loaderData, actionData, startOver }: Route.ComponentProps & { startOver: () => void }) {
  const { address, title, href, isNew, fields, suggestions } = loaderData;
  const result = actionData as EditResult | undefined;
  // Kept until the save works: the next try can fail for another reason.
  const [conflict, setConflict] = useState<EditResult["conflict"]>();
  if (result?.conflict && result.conflict !== conflict) setConflict(result.conflict);
  const [body, setBody] = useState(loaderData.body);
  const [values, setValues] = useState(loaderData.values);
  const [base, setBase] = useState(loaderData.base);
  const [dirty, setDirty] = useState(false);
  const [restored, setRestored] = useState<number>();
  const [hidden, setHidden] = useState<EditResult>();
  // Phones show one part at a time; wider screens show all of them.
  const [tab, setTab] = useState<Tab>("write");
  const [detailsOpen, setDetailsOpen] = useState(isNew);
  const screen = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  useVisibleArea(screen);
  const preview = useFetcher<EditResult>();

  const submitPreview = preview.submit;
  const previewed = useRef(loaderData.body);
  useEffect(() => {
    if (body === previewed.current) return;
    const timer = setTimeout(() => {
      previewed.current = body;
      submitPreview({ intent: "preview", body }, { method: "post" });
    }, 400);
    return () => clearTimeout(timer);
  }, [body, submitPreview]);

  // What was typed and never saved comes back.
  useEffect(() => {
    const draft = readDraft(address);
    if (!draft) return;
    if (draft.body === loaderData.body && Object.entries(draft.values).every(([k, v]) => (loaderData.values[k] ?? "") === v)) return clearDraft(address);
    setBody(draft.body);
    setValues({ ...loaderData.values, ...draft.values });
    setBase(draft.base);
    setDirty(true);
    setRestored(draft.at);
  }, [address, loaderData]);

  const draftTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saveDraft = useCallback(() => {
    clearTimeout(draftTimer.current);
    draftTimer.current = undefined;
    if (!formRef.current) return;
    const form = new FormData(formRef.current);
    const typed = [...form].flatMap(([k, v]) => (k.startsWith("field:") ? [[k.slice("field:".length), String(v).replace(/\r\n/g, "\n")]] : []));
    writeDraft(address, { base, body: String(form.get("body")).replace(/\r\n/g, "\n"), values: Object.fromEntries(typed), at: Date.now() });
  }, [address, base]);
  const changed = () => {
    setDirty(true);
    clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(saveDraft, 500);
  };
  const forget = useCallback(() => {
    clearTimeout(draftTimer.current);
    draftTimer.current = undefined;
    clearDraft(address);
  }, [address]);
  useEffect(() => {
    // Switching apps may be the last thing this tab hears about.
    const flush = () => {
      if (document.visibilityState === "hidden" && draftTimer.current) saveDraft();
    };
    document.addEventListener("visibilitychange", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      clearTimeout(draftTimer.current);
    };
  }, [saveDraft]);

  // Not asked after saving: that leaves by a redirect.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    if (window.confirm("Leave without saving your changes?")) {
      forget();
      blocker.proceed();
    } else blocker.reset();
  }, [blocker, forget]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  return (
    <div ref={screen} className="editor" data-tab={tab}>
      <Form ref={formRef} method="post" onChange={changed}>
        <input type="hidden" name="base" value={conflict?.base ?? base} />

        <div className="editor-bar">
          <Link to={href} className="editor-close" aria-label="Close without saving">
            ✕
          </Link>
          <h1 className="admin-title">
            <span className="editor-verb">{isNew ? "Writing" : "Editing"} </span>
            {title}
          </h1>
          <SubmitButton className="editor-quick-save" busy="Saving…">
            {conflict ? "Replace theirs" : "Save"}
          </SubmitButton>
        </div>
        <div className="editor-tabs" role="group" aria-label="Show">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={tab === t}
              onClick={() => {
                setTab(t);
                if (t === "details") setDetailsOpen(true);
              }}
            >
              {TABS[t]}
            </button>
          ))}
        </div>

        {restored && !result && (
          <p className="admin-ok editor-notice" role="status">
            Your unsaved text from {new Date(restored).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} is back.{" "}
            <button
              type="button"
              onClick={() => {
                if (!window.confirm("Throw away the unsaved text?")) return;
                forget();
                startOver();
              }}
            >
              Discard it
            </button>
          </p>
        )}

        <details key={restored} className="editor-details" open={detailsOpen} onToggle={(e) => setDetailsOpen(e.currentTarget.open)}>
          <summary>Page details</summary>
          <div className="editor-fields">
            {fields.map((f) => (
              <label key={f.key} className="admin-field">
                {f.label}
                {f.type === "select" ? (
                  <select name={`field:${f.key}`} defaultValue={values[f.key]}>
                    {!f.required && <option value="">None yet</option>}
                    {f.options!.map((o) => (
                      <option key={o} value={o}>
                        {CATEGORY_LABELS[o as keyof typeof CATEGORY_LABELS] ?? humanize(o)}
                      </option>
                    ))}
                  </select>
                ) : f.type === "lines" || f.type === "links" ? (
                  <textarea name={`field:${f.key}`} defaultValue={values[f.key]} rows={3} />
                ) : (
                  <input name={`field:${f.key}`} defaultValue={values[f.key]} />
                )}
                {f.hint && <span className="admin-hint">{f.hint}</span>}
              </label>
            ))}
          </div>
        </details>

        <div className="editor-panes">
          <LinkTextarea
            name="body"
            label="Text"
            value={body}
            onChange={(text) => {
              setBody(text);
              changed();
            }}
            suggestions={suggestions}
          />
          <section className="editor-preview" aria-label="Preview">
            <div className="editor-label">Preview</div>
            <div
              onClick={(e) => {
                // Following a link here would leave the editor.
                const link = (e.target as HTMLElement).closest("a");
                if (!link) return;
                e.preventDefault();
                window.open(link.href, "_blank", "noopener");
              }}
            >
              <Html className="article" html={preview.data?.previewHtml ?? loaderData.previewHtml} />
            </div>
          </section>
        </div>
        {!result?.error && <ErrorNote error={preview.data?.error} />}

        {result?.error && result !== hidden && (
          <div className="admin-error editor-notice" role="alert">
            <button type="button" className="editor-hide" aria-label="Hide this message" onClick={() => setHidden(result)}>
              ✕
            </button>
            {result.error}
            {result.problems && (
              <ul>
                {result.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
            {conflict && (
              <details open>
                <summary>Show their version</summary>
                <p>Copy anything you want to keep into your text. Saving again replaces their version with yours.</p>
                {conflict.details.length > 0 && (
                  <ul>
                    {conflict.details.map((d) => (
                      <li key={d}>{d}</li>
                    ))}
                  </ul>
                )}
                <pre className="editor-theirs">{conflict.body}</pre>
              </details>
            )}
          </div>
        )}

        <div className="editor-save">
          <label className="admin-field">
            What did you change?
            <input name="summary" maxLength={100} placeholder="Optional, shown in the page's history" />
          </label>
          <SubmitButton busy="Saving…">{conflict ? "Replace their version" : "Save page"}</SubmitButton>
          <Link to={href}>Cancel</Link>
        </div>
      </Form>
    </div>
  );
}
