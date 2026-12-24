import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { data, Form, Link, redirect, useBlocker, useFetcher } from "react-router";
import type { Route } from "./+types/edit";
import { ErrorNote, SubmitButton } from "../admin/ui";
import { LinkTextarea } from "../components/LinkTextarea";
import { Html } from "../components/wiki";
import { adminEnabled, commitAuthor, getViewer, requireEditor, siteUrl, type Viewer } from "../lib/auth.server";
import { commit, freshen, StagedIO } from "../lib/content.server";
import { getLinkIndex } from "../lib/db.server";
import { openPage, openProposal, pageTitle } from "../lib/edit.server";
import { clearDraft, readDraft, writeDraft } from "../lib/draft";
import { CATEGORY_LABELS, humanize } from "../lib/format";
import { renderMarkdown } from "../lib/markdown.server";
import adminCss from "../styles/admin.css?url";
import { checkStaged } from "../../src/content/check.js";
import { githubConfig } from "../../src/content/github.js";
import { EditConflictError } from "../../src/content/io.js";
import { editorFields, InvalidEditError, pageAddress, writePage, type EditablePage, type EditorField } from "../../src/content/page-file.js";
import { db } from "../../src/db/index.js";
import { getProposal, openProposalFor, propose, ProposalError, revise, type Proposal } from "../../src/proposals/proposals.js";

// The site editor, at /edit/ plus the page's own address: /edit/games/Neva, /edit/mechanics/Dash.
// A mechanic that has no page yet can be written here too. People who can't publish send a proposal
// instead, and ?proposal= goes on with one that is open.

export const links = () => [{ rel: "stylesheet", href: adminCss }];

export const meta = ({ loaderData }: Route.MetaArgs) => [
  { title: `${loaderData ? `Editing ${loaderData.title}` : "Not found"} · duckenclaw wiki` },
  { name: "robots", content: "noindex, nofollow" },
];

const MAX_LENGTH = 200_000; // well over what the check allows, so it gets to explain

/** The open proposal this edit belongs to, if any. */
async function findProposal(request: Request, viewer: Viewer, address: string): Promise<Proposal | null> {
  const id = new URL(request.url).searchParams.get("proposal");
  const userId = viewer.account?.id;
  if (id == null) return viewer.edit === "propose" && userId ? openProposalFor(db, userId, address) : null;
  const p = await getProposal(db, Number(id));
  if (!p || p.address !== address || !(viewer.admin || (userId && p.authorId === userId))) throw data(null, { status: 404 });
  if (p.state !== "open") throw redirect(`/proposals/${p.id}`);
  return p;
}

/** The page as it is now next to what somebody wrote. */
function compare(fields: EditorField[], theirs: EditablePage, values: Record<string, string | undefined>) {
  const lines = (value = "") => value.split(/\r?\n/).map((v) => v.trim()).filter(Boolean).join(", ");
  return {
    body: theirs.body,
    details: fields
      .filter((f) => values[f.key] !== undefined && lines(theirs.values[f.key]) !== lines(values[f.key]))
      .map((f) => `${f.label}: ${lines(theirs.values[f.key]) || "empty"}`),
  };
}

export async function loader({ params, request }: Route.LoaderArgs) {
  const viewer = await requireEditor(request);
  const address = params["*"];
  const page = pageAddress(address);
  if (!page) throw data(null, { status: 404 });
  const proposal = await findProposal(request, viewer, address);
  const io = new StagedIO();
  const opened = proposal ? await openProposal(proposal, page, io) : openPage(page, io);
  if (!opened) throw data(null, { status: 404 });

  const index = await getLinkIndex();
  const fields = editorFields(page.kind);
  const { values, body } = opened.start;
  const notice: EditResult | null = opened.theirs
    ? {
        error: "The page changed in the same places since this was written. Take over what should stay, then save.",
        conflict: { base: opened.base, ...compare(fields, opened.theirs, values) },
      }
    : null;
  return {
    address,
    draftKey: draftKey(address, request.url),
    title: values.title || pageTitle(page),
    href: proposal ? `/proposals/${proposal.id}` : page.href,
    isNew: io.read(page.file) == null,
    base: opened.base,
    fields,
    values,
    body,
    previewHtml: renderMarkdown(body, index, page.game),
    suggestions: index.suggestions(page.game),
    /** Saving sends it to a maintainer instead of publishing it. */
    proposes: !!proposal || viewer.edit === "propose",
    proposal: proposal && { note: proposal.note, carried: !!opened.carried, by: proposal.authorId === viewer.account?.id ? null : (proposal.author?.login ?? "someone who left") },
    notice,
  };
}

/** Unsaved text for a page and for somebody's proposal for it are kept apart. */
function draftKey(address: string, url: string): string {
  const id = new URL(url).searchParams.get("proposal");
  return id ? `${address}?proposal=${id}` : address;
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
  const viewer = await getViewer(request);
  // No redirect to the login page here: it would throw away what was written.
  if (!viewer.edit) return { error: "You're signed out, or your account can't edit here. Sign in from another tab, then save again; your text is still here." };
  const address = params["*"];
  const page = pageAddress(address);
  if (!page) throw data(null, { status: 404 });

  const form = await request.formData();
  const body = String(form.get("body") ?? "");
  if (body.length > MAX_LENGTH) return { error: "This page is too long." };
  if (form.get("intent") === "preview") return { previewHtml: renderMarkdown(body, await getLinkIndex(), page.game) };

  try {
    await freshen();
    const proposal = await findProposal(request, viewer, address);
    const io = new StagedIO();
    const current = proposal ? await openProposal(proposal, page, io) : openPage(page, io);
    if (!current) return { error: "This page doesn't exist any more." };
    const fields = editorFields(page.kind);
    const values = Object.fromEntries(fields.map((f) => [f.key, form.get(`field:${f.key}`)?.toString()]));
    if (current.base !== form.get("base")) {
      return {
        error: `Someone changed this ${proposal ? "page or proposal" : "page"} while you were editing. Nothing was saved, and your text is still here.`,
        conflict: { base: current.base, ...compare(fields, current.theirs ?? current.start, values) },
      };
    }

    const content = writePage(current.raw, page.kind, { values, body });
    io.write(page.file, content);
    if (!io.changes.size) return proposal ? { error: "This is the same as the page on the site now. If that's right, withdraw the proposal instead." } : redirect(page.href);
    if (proposal && content === current.raw && !current.carried && !current.theirs) return redirect(`/proposals/${proposal.id}`);

    const problems = checkStaged(io.root, io.changes);
    if (problems.length) return { error: "Nothing was saved yet. Please fix this first:", problems };

    const title = values.title?.trim() || pageTitle(page);
    const summary = String(form.get("summary") ?? "").replace(/\s+/g, " ").trim().slice(0, 100);
    const author = await commitAuthor(viewer);
    const [file] = io.files();
    if (proposal) {
      const byAuthor = proposal.authorId === viewer.account?.id;
      await revise(db, githubConfig()!, proposal.id, proposal.headSha, author, { address, title, summary, file }, !byAuthor);
      return redirect(`/proposals/${proposal.id}${byAuthor ? "?sent" : ""}`);
    }
    if (viewer.edit === "propose") {
      const { id, login, author: by } = viewer.account!;
      return redirect(`/proposals/${await propose(db, githubConfig()!, { id, login, ...by }, { address, title, summary, file }, siteUrl())}?sent`);
    }
    await commit(io, `${current.base ? "Edit" : "Add"} ${title}${summary && `: ${summary}`}`, author);
    return redirect(page.href);
  } catch (err) {
    if (err instanceof Response || !(err instanceof Error)) throw err;
    if (err instanceof InvalidEditError || err instanceof ProposalError) return { error: err.message };
    if (err instanceof EditConflictError) return { error: "Someone saved this page at the same moment. Nothing of yours was saved; save again to see their version." };
    console.error("[edit]", err);
    return { error: `Couldn't save, and your text is still here: ${err.message}` };
  }
}

/** Reloading after a preview would only fetch the same page again. */
export const shouldRevalidate = () => false;

/** Phones lose their connection: say so and keep the text, instead of showing the error page. */
export async function clientAction({ params, request, serverAction }: Route.ClientActionArgs) {
  try {
    return await serverAction();
  } catch (err) {
    if (err instanceof Response && err.status >= 300 && err.status < 400) clearDraft(draftKey(params["*"], request.url)); // saved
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
  return <Editor key={`${props.loaderData.draftKey}#${round}`} {...props} startOver={() => setRound(round + 1)} />;
}

function Editor({ loaderData, actionData, startOver }: Route.ComponentProps & { startOver: () => void }) {
  const { draftKey: address, title, href, isNew, fields, suggestions, proposes, proposal } = loaderData;
  const result = (actionData as EditResult | undefined) ?? loaderData.notice ?? undefined;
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
            {proposal ? "Save" : proposes ? "Send" : conflict ? "Replace theirs" : "Save"}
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

        {proposes && (
          <div className="editor-notice editor-review-note">
            {proposal?.by
              ? `You're changing ${proposal.by}'s proposal.`
              : proposal
                ? "This is your open proposal; saving updates it."
                : "A maintainer reads your edit before it goes live."}
            {proposal?.carried && " The page changed since it was written, so the change was moved onto the newest version. Check that it still fits."}
            {proposal?.note && <p className="proposal-note">To change: {proposal.note}</p>}
          </div>
        )}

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
                <p>Copy anything you want to keep into your text. {proposes ? "What you send replaces it, once published." : "Saving again replaces their version with yours."}</p>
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
            <input name="summary" maxLength={100} placeholder={proposes ? "Helps the maintainer; anyone can read it" : "Optional, shown in the page's history"} />
          </label>
          <SubmitButton busy={proposes ? "Sending…" : "Saving…"}>{proposal ? "Save proposal" : proposes ? "Send for review" : conflict ? "Replace their version" : "Save page"}</SubmitButton>
          <Link to={href}>Cancel</Link>
        </div>
      </Form>
    </div>
  );
}
